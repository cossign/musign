import SwiftUI
import SwiftData

struct SearchView: View {
    @Environment(\.modelContext) private var modelContext
    @Query private var savedTracks: [SavedTrackEntity]

    @State private var query = ""
    @State private var results: [Track] = []
    @State private var isSearching = false
    @State private var errorText: String?

    var body: some View {
        NavigationStack {
            List {
                if isSearching {
                    HStack {
                        Spacer()
                        ProgressView("검색 중...")
                        Spacer()
                    }
                    .listRowSeparator(.hidden)
                } else if let errorText {
                    Text(errorText)
                        .foregroundStyle(.red)
                        .font(.footnote)
                } else {
                    ForEach(results) { track in
                        TrackRowView(
                            track: track,
                            isSaved: savedTracks.contains { $0.videoID == track.videoID },
                            onTap: {
                                AudioManager.shared.play(track: track, in: results)
                            },
                            onToggleSave: {
                                toggleSave(track)
                            }
                        )
                    }
                }
            }
            .listStyle(.plain)
            .safeAreaInset(edge: .bottom) {
                Color.clear.frame(height: 70)
            }
            .navigationTitle("검색")
            .searchable(text: $query, prompt: "곡, 아티스트, 유튜브 영상 검색")
            .onSubmit(of: .search) {
                performSearch()
            }
        }
    }

    private func performSearch() {
        Task {
            isSearching = true
            errorText = nil
            do {
                results = try await SearchService.shared.search(query: query)
            } catch {
                errorText = "검색 오류: \(error.localizedDescription)"
            }
            isSearching = false
        }
    }

    private func toggleSave(_ track: Track) {
        if let existing = savedTracks.first(where: { $0.videoID == track.videoID }) {
            modelContext.delete(existing)
        } else {
            modelContext.insert(SavedTrackEntity(from: track))
        }
    }
}

struct TrackRowView: View {
    let track: Track
    let isSaved: Bool
    let onTap: () -> Void
    let onToggleSave: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            AsyncImage(url: track.thumbnailURL) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Color.gray.opacity(0.25)
            }
            .frame(width: 54, height: 54)
            .clipShape(RoundedRectangle(cornerRadius: 8))

            VStack(alignment: .leading, spacing: 4) {
                Text(track.title)
                    .font(.subheadline.weight(.medium))
                    .lineLimit(2)
                HStack(spacing: 6) {
                    Text(track.artist)
                    Text("•")
                    Text(track.durationText)
                }
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
            }

            Spacer()

            Button {
                onToggleSave()
            } label: {
                Image(systemName: isSaved ? "heart.fill" : "heart")
                    .foregroundStyle(isSaved ? .pink : .secondary)
                    .padding(6)
            }
            .buttonStyle(.plain)
        }
        .contentShape(Rectangle())
        .onTapGesture {
            onTap()
        }
    }
}