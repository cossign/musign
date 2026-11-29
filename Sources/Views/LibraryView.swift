import SwiftUI
import SwiftData

struct LibraryView: View {
    @Environment(\.modelContext) private var modelContext
    @Query(sort: \SavedTrackEntity.addedAt, order: .reverse) private var savedEntities: [SavedTrackEntity]

    var body: some View {
        NavigationStack {
            Group {
                if savedEntities.isEmpty {
                    ContentUnavailableView(
                        "보관함이 비어 있습니다",
                        systemImage: "music.note.list",
                        description: Text("검색 탭에서 하트(♥)를 눌러 곡을 저장하세요.")
                    )
                } else {
                    let tracks = savedEntities.map { $0.toTrack() }
                    List {
                        // 전체 재생 / 셔플 재생 버튼
                        HStack(spacing: 12) {
                            Button {
                                if let first = tracks.first {
                                    AudioManager.shared.play(track: first, in: tracks)
                                }
                            } label: {
                                Label("전체 재생", systemImage: "play.fill")
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 10)
                                    .background(Color.pink)
                                    .foregroundStyle(.white)
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                            }
                            .buttonStyle(.plain)

                            Button {
                                let shuffled = tracks.shuffled()
                                if let first = shuffled.first {
                                    AudioManager.shared.play(track: first, in: shuffled)
                                }
                            } label: {
                                Label("셔플", systemImage: "shuffle")
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 10)
                                    .background(Color.gray.opacity(0.15))
                                    .foregroundStyle(.primary)
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                            }
                            .buttonStyle(.plain)
                        }
                        .listRowSeparator(.hidden)

                        ForEach(savedEntities) { entity in
                            let track = entity.toTrack()
                            TrackRowView(
                                track: track,
                                isSaved: true,
                                onTap: {
                                    AudioManager.shared.play(track: track, in: tracks)
                                },
                                onToggleSave: {
                                    modelContext.delete(entity)
                                }
                            )
                        }
                        .onDelete { indexSet in
                            for index in indexSet {
                                modelContext.delete(savedEntities[index])
                            }
                        }
                    }
                    .listStyle(.plain)
                    .safeAreaInset(edge: .bottom) {
                        Color.clear.frame(height: 70)
                    }
                }
            }
            .navigationTitle("보관함")
        }
    }
}