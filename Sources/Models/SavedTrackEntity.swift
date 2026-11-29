import Foundation
import SwiftData

@Model
final class SavedTrackEntity {
    @Attribute(.unique) var videoID: String
    var title: String
    var artist: String
    var thumbnailURLString: String?
    var durationText: String
    var addedAt: Date

    init(from track: Track) {
        self.videoID = track.videoID
        self.title = track.title
        self.artist = track.artist
        self.thumbnailURLString = track.thumbnailURL?.absoluteString
        self.durationText = track.durationText
        self.addedAt = Date()
    }

    func toTrack() -> Track {
        Track(
            videoID: videoID,
            title: title,
            artist: artist,
            thumbnailURL: thumbnailURLString.flatMap { URL(string: $0) },
            durationText: durationText
        )
    }
}