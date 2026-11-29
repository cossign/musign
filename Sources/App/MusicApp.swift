import SwiftUI
import SwiftData

@main
struct MusicApp: App {
    // 앱 실행 즉시 백그라운드 오디오 세션 및 원격 제어 센터 초기화
    private let audioManager = AudioManager.shared

    var body: some Scene {
        WindowGroup {
            MainTabView()
        }
        .modelContainer(for: SavedTrackEntity.self)
    }
}