import SwiftUI

struct MiniPlayerView: View {
    let audioManager = AudioManager.shared
    let onTapExpand: () -> Void

    var body: some View {
        if let track = audioManager.currentTrack {
            VStack(spacing: 0) {
                HStack(spacing: 12) {
                    AsyncImage(url: track.thumbnailURL) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        Color.gray.opacity(0.3)
                    }
                    .frame(width: 44, height: 44)
                    .clipShape(RoundedRectangle(cornerRadius: 8))

                    VStack(alignment: .leading, spacing: 2) {
                        Text(track.title)
                            .font(.subheadline.weight(.semibold))
                            .lineLimit(1)
                        Text(track.artist)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }

                    Spacer()

                    if audioManager.isLoading {
                        ProgressView()
                            .padding(.trailing, 8)
                    } else {
                        Button {
                            audioManager.togglePlayPause()
                        } label: {
                            Image(systemName: audioManager.isPlaying ? "pause.fill" : "play.fill")
                                .font(.title3)
                                .frame(width: 36, height: 36)
                        }
                        .tint(.primary)

                        Button {
                            audioManager.playNext()
                        } label: {
                            Image(systemName: "forward.fill")
                                .font(.body)
                                .frame(width: 36, height: 36)
                        }
                        .tint(.primary)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)

                // 하단 얇은 진행률 바
                GeometryReader { geo in
                    let progress = audioManager.duration > 0
                        ? min(max(audioManager.currentTime / audioManager.duration, 0), 1)
                        : 0
                    Rectangle()
                        .fill(Color.pink)
                        .frame(width: geo.size.width * progress, height: 2)
                }
                .frame(height: 2)
            }
            .background(.ultraThinMaterial)
            .clipShape(RoundedRectangle(cornerRadius: 14))
            .shadow(color: .black.opacity(0.15), radius: 8, y: 4)
            .padding(.horizontal, 10)
            .contentShape(Rectangle())
            .onTapGesture {
                onTapExpand()
            }
        }
    }
}