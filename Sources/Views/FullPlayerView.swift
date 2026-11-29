import SwiftUI
import SwiftData

struct FullPlayerView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var modelContext
    @Query private var savedTracks: [SavedTrackEntity]

    let audioManager = AudioManager.shared
    @State private var isDraggingSlider = false
    @State private var sliderValue: Double = 0

    var body: some View {
        NavigationStack {
            VStack(spacing: 24) {
                Spacer()

                if let track = audioManager.currentTrack {
                    // 앨범 아트
                    AsyncImage(url: track.thumbnailURL) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        RoundedRectangle(cornerRadius: 16)
                            .fill(Color.gray.opacity(0.2))
                            .overlay(Image(systemName: "music.note").font(.largeTitle))
                    }
                    .frame(width: 280, height: 280)
                    .clipShape(RoundedRectangle(cornerRadius: 20))
                    .shadow(color: .black.opacity(0.25), radius: 16, y: 8)

                    // 곡 제목 & 보관함 저장 버튼
                    HStack {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(track.title)
                                .font(.title3.bold())
                                .lineLimit(2)
                            Text(track.artist)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }

                        Spacer()

                        let isSaved = savedTracks.contains { $0.videoID == track.videoID }
                        Button {
                            toggleSave(track: track, isSaved: isSaved)
                        } label: {
                            Image(systemName: isSaved ? "heart.fill" : "heart")
                                .font(.title2)
                                .foregroundStyle(isSaved ? .pink : .secondary)
                        }
                    }
                    .padding(.horizontal, 24)

                    // 재생 시간 슬라이더
                    VStack(spacing: 6) {
                        Slider(
                            value: Binding(
                                get: { isDraggingSlider ? sliderValue : audioManager.currentTime },
                                set: { newValue in
                                    isDraggingSlider = true
                                    sliderValue = newValue
                                }
                            ),
                            in: 0...max(audioManager.duration, 1),
                            onEditingChanged: { editing in
                                if !editing {
                                    audioManager.seek(to: sliderValue)
                                    isDraggingSlider = false
                                }
                            }
                        )
                        .tint(.pink)

                        HStack {
                            Text(formatTime(isDraggingSlider ? sliderValue : audioManager.currentTime))
                            Spacer()
                            Text(formatTime(audioManager.duration))
                        }
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                    }
                    .padding(.horizontal, 24)

                    // 재생 컨트롤 버튼
                    HStack(spacing: 40) {
                        Button {
                            audioManager.playPrevious()
                        } label: {
                            Image(systemName: "backward.fill")
                                .font(.title)
                        }

                        Button {
                            audioManager.togglePlayPause()
                        } label: {
                            Image(systemName: audioManager.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                                .font(.system(size: 68))
                        }

                        Button {
                            audioManager.playNext()
                        } label: {
                            Image(systemName: "forward.fill")
                                .font(.title)
                        }
                    }
                    .tint(.primary)

                    // 한 곡 반복 토글 및 에러 표시
                    HStack {
                        Button {
                            audioManager.isRepeatOne.toggle()
                        } label: {
                            Label(
                                audioManager.isRepeatOne ? "한 곡 반복 켜짐" : "한 곡 반복",
                                systemImage: "repeat.1"
                            )
                            .font(.caption.weight(.medium))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .background(audioManager.isRepeatOne ? Color.pink.opacity(0.15) : Color.gray.opacity(0.12))
                            .foregroundStyle(audioManager.isRepeatOne ? .pink : .secondary)
                            .clipShape(Capsule())
                        }
                    }

                    if let error = audioManager.errorMessage {
                        Text(error)
                            .font(.caption)
                            .foregroundStyle(.red)
                            .padding(.horizontal)
                    }
                }

                Spacer()
            }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "chevron.down.circle.fill")
                            .font(.title3)
                            .foregroundStyle(.secondary)
                    }
                }
            }
        }
    }

    private func toggleSave(track: Track, isSaved: Bool) {
        if isSaved {
            if let existing = savedTracks.first(where: { $0.videoID == track.videoID }) {
                modelContext.delete(existing)
            }
        } else {
            modelContext.insert(SavedTrackEntity(from: track))
        }
    }

    private func formatTime(_ seconds: Double) -> String {
        guard seconds.isFinite && seconds >= 0 else { return "0:00" }
        let total = Int(seconds)
        return String(format: "%d:%02d", total / 60, total % 60)
    }
}