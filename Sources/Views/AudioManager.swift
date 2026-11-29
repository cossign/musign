import Foundation
import AVFoundation
import MediaPlayer
import UIKit
import Observation

@MainActor
@Observable
final class AudioManager {
    static let shared = AudioManager()

    // 재생 상태
    var currentTrack: Track?
    var queue: [Track] = []
    var currentIndex: Int = 0
    var isPlaying: Bool = false
    var isLoading: Bool = false
    var errorMessage: String?

    // 타임라인 및 옵션
    var currentTime: Double = 0
    var duration: Double = 0
    var isRepeatOne: Bool = false

    // 내부 플레이어 및 캐시
    private var player: AVPlayer?
    private var timeObserver: Any?
    private var prefetchedURLs: [String: URL] = [:]
    private var isPrefetchingNext: Bool = false

    private init() {
        setupAudioSession()
        setupRemoteCommands()
        setupNotifications()
    }

    // MARK: - 1. 백그라운드 오디오 세션 및 인터럽션 대응
    private func setupAudioSession() {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default)
            try session.setActive(true)
        } catch {
            print("AudioSession error: \(error.localizedDescription)")
        }
    }

    private func setupNotifications() {
        // 곡 재생 완료 감지 -> 자동 다음 곡 전환
        NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.handleTrackDidEnd()
            }
        }

        // 전화 수신 등 오디오 중단(Interruption) 복구
        NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: nil,
            queue: .main
        ) { [weak self] notification in
            guard let userInfo = notification.userInfo,
                  let typeValue = userInfo[AVAudioSessionInterruptionTypeKey] as? UInt,
                  let type = AVAudioSession.InterruptionType(rawValue: typeValue) else { return }

            Task { @MainActor in
                if type == .began {
                    self?.isPlaying = false
                } else if type == .ended {
                    let optionsValue = userInfo[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
                    let options = AVAudioSession.InterruptionOptions(rawValue: optionsValue)
                    if options.contains(.shouldResume) {
                        self?.player?.play()
                        self?.isPlaying = true
                        self?.updateNowPlayingPlaybackState()
                    }
                }
            }
        }
    }

    // MARK: - 2. 재생 및 대기열(Queue) 제어
    func play(track: Track, in newQueue: [Track]? = nil) {
        if let newQueue {
            self.queue = newQueue
            self.currentIndex = newQueue.firstIndex(of: track) ?? 0
        } else if !queue.contains(track) {
            self.queue = [track]
            self.currentIndex = 0
        }

        loadAndPlay(track: track)
    }

    private func loadAndPlay(track: Track) {
        currentTrack = track
        isLoading = true
        errorMessage = nil
        currentTime = 0
        duration = 0
        isPrefetchingNext = false

        setupAudioSession()
        updateNowPlayingMetadata(for: track, artwork: nil)

        // 썸네일 비동기 로드 -> 잠금 화면 앨범 아트 적용
        if let thumbURL = track.thumbnailURL {
            Task {
                if let image = await fetchArtwork(from: thumbURL) {
                    updateNowPlayingMetadata(for: track, artwork: image)
                }
            }
        }

        Task {
            do {
                let streamURL: URL
                if let cached = prefetchedURLs[track.videoID] {
                    streamURL = cached
                    prefetchedURLs.removeValue(forKey: track.videoID)
                } else {
                    streamURL = try await StreamService.shared.extractAudioURL(videoID: track.videoID)
                }

                startPlayer(with: streamURL)
            } catch {
                self.isLoading = false
                self.isPlaying = false
                self.errorMessage = "재생 실패: \(error.localizedDescription)"
            }
        }
    }

    private func startPlayer(with url: URL) {
        if let timeObserver, let player {
            player.removeTimeObserver(timeObserver)
            self.timeObserver = nil
        }

        let item = AVPlayerItem(url: url)
        let newPlayer = AVPlayer(playerItem: item)
        newPlayer.automaticallyWaitsToMinimizeStalling = true
        self.player = newPlayer

        newPlayer.play()
        self.isPlaying = true
        self.isLoading = false
        updateNowPlayingPlaybackState()

        // 0.5초마다 재생 시간 갱신 및 다음 곡 프리페칭 체크
        let interval = CMTime(seconds: 0.5, preferredTimescale: CMTimeScale(NSEC_PER_SEC))
        timeObserver = newPlayer.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] time in
            Task { @MainActor in
                guard let self, let currentItem = self.player?.currentItem else { return }
                let currentSec = time.seconds
                let totalSec = currentItem.duration.seconds

                if currentSec.isFinite {
                    self.currentTime = currentSec
                }
                if totalSec.isFinite && totalSec > 0 {
                    self.duration = totalSec
                    self.updateNowPlayingPlaybackState()

                    // 종료 15초 전 다음 곡 오디오 URL 미리 추출
                    if (totalSec - currentSec) <= 15 && !self.isPrefetchingNext {
                        self.prefetchNextTrack()
                    }
                }
            }
        }
    }

    func togglePlayPause() {
        guard let player else { return }
        if isPlaying {
            player.pause()
            isPlaying = false
        } else {
            setupAudioSession()
            player.play()
            isPlaying = true
        }
        updateNowPlayingPlaybackState()
    }

    func seek(to seconds: Double) {
        guard let player else { return }
        let target = CMTime(seconds: seconds, preferredTimescale: 600)
        player.seek(to: target) { [weak self] _ in
            Task { @MainActor in
                self?.currentTime = seconds
                self?.updateNowPlayingPlaybackState()
            }
        }
    }

    func playNext() {
        guard !queue.isEmpty else { return }
        let nextIndex = (currentIndex + 1) % queue.count
        currentIndex = nextIndex
        loadAndPlay(track: queue[nextIndex])
    }

    func playPrevious() {
        guard !queue.isEmpty else { return }
        if currentTime > 3.0 {
            seek(to: 0)
            return
        }
        let prevIndex = (currentIndex - 1 + queue.count) % queue.count
        currentIndex = prevIndex
        loadAndPlay(track: queue[prevIndex])
    }

    private func handleTrackDidEnd() {
        if isRepeatOne, let currentTrack {
            seek(to: 0)
            player?.play()
            isPlaying = true
            updateNowPlayingPlaybackState()
        } else if queue.count > 1 {
            playNext()
        } else {
            isPlaying = false
            seek(to: 0)
        }
    }

    // MARK: - 3. 다음 곡 프리페칭 (무중단 전환)
    private func prefetchNextTrack() {
        guard queue.count > 1 else { return }
        isPrefetchingNext = true
        let nextIndex = (currentIndex + 1) % queue.count
        let nextTrack = queue[nextIndex]

        guard prefetchedURLs[nextTrack.videoID] == nil else { return }

        Task {
            if let url = try? await StreamService.shared.extractAudioURL(videoID: nextTrack.videoID) {
                self.prefetchedURLs[nextTrack.videoID] = url
            }
        }
    }

    // MARK: - 4. 잠금 화면 & 제어 센터 & 에어팟 물리 버튼 연동
    private func setupRemoteCommands() {
        let commandCenter = MPRemoteCommandCenter.shared()

        commandCenter.playCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                if self?.isPlaying == false { self?.togglePlayPause() }
            }
            return .success
        }

        commandCenter.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                if self?.isPlaying == true { self?.togglePlayPause() }
            }
            return .success
        }

        commandCenter.togglePlayPauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                self?.togglePlayPause()
            }
            return .success
        }

        commandCenter.nextTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                self?.playNext()
            }
            return .success
        }

        commandCenter.previousTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor in
                self?.playPrevious()
            }
            return .success
        }

        commandCenter.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let posEvent = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            Task { @MainActor in
                self?.seek(to: posEvent.positionTime)
            }
            return .success
        }
    }

    private func updateNowPlayingMetadata(for track: Track, artwork: UIImage?) {
        var info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
        info[MPMediaItemPropertyTitle] = track.title
        info[MPMediaItemPropertyArtist] = track.artist

        if let artwork {
            info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: artwork.size) { _ in artwork }
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func updateNowPlayingPlaybackState() {
        var info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
        info[MPMediaItemPropertyPlaybackDuration] = duration
        info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = currentTime
        info[MPNowPlayingInfoPropertyPlaybackRate] = isPlaying ? 1.0 : 0.0
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func fetchArtwork(from url: URL) async -> UIImage? {
        guard let (data, _) = try? await URLSession.shared.data(from: url) else { return nil }
        return UIImage(data: data)
    }
}