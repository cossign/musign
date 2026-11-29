import Foundation

struct Track: Identifiable, Codable, Hashable {
    var id: String { videoID }
    let videoID: String
    let title: String
    let artist: String
    let thumbnailURL: URL?
    let durationText: String
}
