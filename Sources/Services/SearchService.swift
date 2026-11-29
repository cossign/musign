import Foundation

final class SearchService {
    static let shared = SearchService()
    private init() {}

    private let endpoint = URL(string: "https://www.youtube.com/youtubei/v1/search?prettyPrint=false")!

    func search(query: String) async throws -> [Track] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return [] }

        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15", forHTTPHeaderField: "User-Agent")

        let body: [String: Any] = [
            "context": [
                "client": [
                    "clientName": "WEB",
                    "clientVersion": "2.20260101.00.00",
                    "hl": "ko",
                    "gl": "KR"
                ]
            ],
            "query": trimmed
        ]
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, _) = try await URLSession.shared.data(for: request)
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return []
        }

        var tracks: [Track] = []
        var seenIDs = Set<String>()
        extractVideoRenderers(from: root, into: &tracks, seenIDs: &seenIDs)
        return tracks
    }

    /// 유튜브 응답 JSON 구조 변경에 강하도록 트리를 순회하며 videoRenderer 객체만 추출
    private func extractVideoRenderers(from node: Any, into tracks: inout [Track], seenIDs: inout Set<String>) {
        if let dict = node as? [String: Any] {
            if let renderer = dict["videoRenderer"] as? [String: Any],
               let track = parseVideoRenderer(renderer),
               !seenIDs.contains(track.videoID) {
                seenIDs.insert(track.videoID)
                tracks.append(track)
            } else {
                for value in dict.values {
                    extractVideoRenderers(from: value, into: &tracks, seenIDs: &seenIDs)
                }
            }
        } else if let array = node as? [Any] {
            for item in array {
                extractVideoRenderers(from: item, into: &tracks, seenIDs: &seenIDs)
            }
        }
    }

    private func parseVideoRenderer(_ renderer: [String: Any]) -> Track? {
        guard let videoID = renderer["videoId"] as? String else { return nil }

        // 라이브 스트리밍(길이 텍스트 없음) 제외
        guard let lengthObj = renderer["lengthText"] as? [String: Any],
              let durationText = lengthObj["simpleText"] as? String else {
            return nil
        }

        let titleRuns = (renderer["title"] as? [String: Any])?["runs"] as? [[String: Any]]
        let title = titleRuns?.first?["text"] as? String ?? "제목 없음"

        let ownerRuns = (renderer["ownerText"] as? [String: Any])?["runs"] as? [[String: Any]]
        let artist = ownerRuns?.first?["text"] as? String ?? "알 수 없는 아티스트"

        let thumbnailURL = URL(string: "https://i.ytimg.com/vi/\(videoID)/hqdefault.jpg")

        return Track(
            videoID: videoID,
            title: title,
            artist: artist,
            thumbnailURL: thumbnailURL,
            durationText: durationText
        )
    }
}
