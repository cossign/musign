import Foundation
import YouTubeKit

enum StreamExtractionError: LocalizedError {
    case noCompatibleAudioStream

    var errorDescription: String? {
        switch self {
        case .noCompatibleAudioStream:
            return "iOS AVPlayer와 호환되는 .m4a 오디오 스트림을 찾을 수 없습니다."
        }
    }
}

final class StreamService {
    static let shared = StreamService()
    private init() {}

    /// videoID로부터 영상이 제외된 최고 음질의 .m4a(AAC) 직통 스트림 URL을 추출합니다.
    func extractAudioURL(videoID: String) async throws -> URL {
        let streams = try await YouTube(videoID: videoID).streams
        let audioOnlyStreams = streams.filterAudioOnly()

        // iOS AVPlayer는 WebM(Opus)을 기본 지원하지 않으므로 반드시 .m4a(AAC) 컨테이너를 우선 선택
        if let bestM4A = audioOnlyStreams
            .filter({ $0.fileExtension == .m4a })
            .highestAudioBitrateStream() {
            return bestM4A.url
        }

        if let fallbackStream = audioOnlyStreams.highestAudioBitrateStream() {
            return fallbackStream.url
        }

        throw StreamExtractionError.noCompatibleAudioStream
    }
}
