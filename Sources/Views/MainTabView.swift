import SwiftUI

struct MainTabView: View {
    @State private var isFullPlayerPresented = false

    var body: some View {
        ZStack(alignment: .bottom) {
            TabView {
                SearchView()
                    .tabItem {
                        Label("검색", systemImage: "magnifyingglass")
                    }

                LibraryView()
                    .tabItem {
                        Label("보관함", systemImage: "music.note.list")
                    }
            }
            .tint(.pink)

            // 탭 바 바로 위에 플로팅 미니 플레이어 배치
            MiniPlayerView {
                isFullPlayerPresented = true
            }
            .padding(.bottom, 54)
        }
        .sheet(isPresented: $isFullPlayerPresented) {
            FullPlayerView()
        }
    }
}