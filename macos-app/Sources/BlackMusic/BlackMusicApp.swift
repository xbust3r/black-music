import AppKit
import SwiftUI

final class BlackMusicAppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }
}

@main
struct BlackMusicApp: App {
    @NSApplicationDelegateAdaptor(BlackMusicAppDelegate.self) var appDelegate
    @StateObject private var store = AppStore()

    var body: some Scene {
        WindowGroup("Black Music") {
            RootWindowView(store: store, audio: store.audio)
                .environmentObject(store)
                .preferredColorScheme(.dark)
                .frame(minWidth: 960, minHeight: 620)
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1280, height: 820)
        .commands {
            CommandMenu("Reproducción") {
                Button(store.audio.isPlaying ? "Pausar" : "Reproducir") {
                    store.togglePlayPause()
                }
                .keyboardShortcut("p", modifiers: [.command])
                .disabled(!store.isAuthenticated)

                Divider()

                Button("Siguiente canción") {
                    store.nextTrack()
                }
                .keyboardShortcut(.rightArrow, modifiers: [.command])
                .disabled(!store.isAuthenticated)

                Button("Canción anterior") {
                    store.previousTrack()
                }
                .keyboardShortcut(.leftArrow, modifiers: [.command])
                .disabled(!store.isAuthenticated)

                Divider()

                Button("Subir volumen") {
                    store.adjustVolume(delta: 0.1)
                }
                .keyboardShortcut(.upArrow, modifiers: [.command])

                Button("Bajar volumen") {
                    store.adjustVolume(delta: -0.1)
                }
                .keyboardShortcut(.downArrow, modifiers: [.command])

                Divider()

                Button(store.shuffleEnabled ? "Desactivar aleatorio" : "Activar aleatorio") {
                    store.shuffleEnabled.toggle()
                }
                .keyboardShortcut("s", modifiers: [.command, .shift])

                Button("Cambiar modo de repetición") {
                    store.repeatMode = store.repeatMode.next()
                }
                .keyboardShortcut("r", modifiers: [.command])
            }

            CommandMenu("Biblioteca") {
                Button("Mostrar / Ocultar cola A continuación") {
                    withAnimation(.easeInOut(duration: 0.2)) {
                        store.showQueueInspector.toggle()
                    }
                }
                .keyboardShortcut("u", modifiers: [.command])
                .disabled(!store.isAuthenticated)

                Button("Reproductor en grande") {
                    withAnimation(.spring(response: 0.32, dampingFraction: 0.86)) {
                        store.showNowPlayingOverlay.toggle()
                    }
                }
                .keyboardShortcut("f", modifiers: [.command, .shift])
                .disabled(store.currentTrack == nil)

                Divider()

                Button("Sincronizar Google Drive") {
                    store.triggerDriveSync()
                }
                .keyboardShortcut("r", modifiers: [.command, .shift])
                .disabled(!store.isAuthenticated || store.isOfflineMode || store.isSyncingDrive)
            }
        }
    }
}

struct RootWindowView: View {
    @ObservedObject var store: AppStore
    @ObservedObject var audio: AudioPlayerEngine
    @State private var keyMonitorInstalled = false

    var body: some View {
        Group {
            if !store.isAuthenticated {
                LoginView()
            } else {
                ZStack {
                    NavigationSplitView {
                        SidebarView()
                    } detail: {
                        VStack(spacing: 0) {
                            AppleMusicTopBar(audio: audio)
                            HStack(spacing: 0) {
                                MainContentView(audio: audio)
                                if store.showQueueInspector {
                                    QueueInspectorView(audio: audio)
                                        .transition(.move(edge: .trailing))
                                }
                            }
                        }
                    }
                    .navigationSplitViewStyle(.balanced)

                    if store.showNowPlayingOverlay {
                        FullNowPlayingOverlay(audio: audio)
                    }
                }
                .onAppear {
                    installKeyboardMonitor()
                }
            }
        }
    }

    private func installKeyboardMonitor() {
        guard !keyMonitorInstalled else { return }
        keyMonitorInstalled = true
        NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            // Don't steal Space or Escape when typing inside a text field (Search / Login)
            if let responder = NSApp.keyWindow?.firstResponder, responder is NSTextView {
                return event
            }
            if event.keyCode == 49 && event.modifierFlags.intersection([.command, .option, .control]).isEmpty {
                // Spacebar -> Play / Pause
                Task { @MainActor in
                    store.togglePlayPause()
                }
                return nil
            }
            if event.keyCode == 53 && store.showNowPlayingOverlay {
                // Escape -> Minimize full Now Playing overlay
                Task { @MainActor in
                    withAnimation(.spring(response: 0.3, dampingFraction: 0.88)) {
                        store.showNowPlayingOverlay = false
                    }
                }
                return nil
            }
            return event
        }
    }
}
