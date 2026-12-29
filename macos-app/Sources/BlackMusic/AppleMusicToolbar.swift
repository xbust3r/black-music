import SwiftUI

/// Authentic Apple Music macOS unified top player bar:
/// Left: Transport controls | Center: Frosted Glass LCD Now Playing pill with hairline scrubber | Right: Volume + Queue toggle
struct AppleMusicTopBar: View {
    @EnvironmentObject var store: AppStore
    @ObservedObject var audio: AudioPlayerEngine

    @State private var isScrubbing: Bool = false
    @State private var scrubValue: Double = 0
    @State private var isHoveringLCD: Bool = false

    var body: some View {
        HStack(spacing: 14) {
            // Left: Navigation Back/Forward + Apple Music Transport Cluster
            HStack(spacing: 6) {
                HStack(spacing: 2) {
                    toolbarIconButton("chevron.left", help: "Atrás", disabled: !store.canGoBack) {
                        store.goBack()
                    }
                    toolbarIconButton("chevron.right", help: "Adelante", disabled: !store.canGoForward) {
                        store.goForward()
                    }
                }
                .padding(.trailing, 8)

                // Shuffle
                Button {
                    store.shuffleEnabled.toggle()
                } label: {
                    Image(systemName: "shuffle")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(store.shuffleEnabled ? BMTheme.accentBlueBright : .secondary)
                        .frame(width: 26, height: 26)
                }
                .buttonStyle(.plain)
                .help("Aleatorio")

                // Previous
                Button {
                    store.previousTrack()
                } label: {
                    Image(systemName: "backward.fill")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(.primary)
                        .frame(width: 28, height: 28)
                }
                .buttonStyle(.plain)
                .help("Anterior (⌘←)")

                // Play / Pause
                Button {
                    store.togglePlayPause()
                } label: {
                    Group {
                        if store.loadingTrackId != nil {
                            ProgressView()
                                .controlSize(.small)
                        } else {
                            Image(systemName: audio.isPlaying ? "pause.fill" : "play.fill")
                                .font(.system(size: 20, weight: .bold))
                                .foregroundStyle(.primary)
                        }
                    }
                    .frame(width: 32, height: 32)
                }
                .buttonStyle(.plain)
                .help("Reproducir / Pausar (Espacio)")

                // Next
                Button {
                    store.nextTrack()
                } label: {
                    Image(systemName: "forward.fill")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(.primary)
                        .frame(width: 28, height: 28)
                }
                .buttonStyle(.plain)
                .help("Siguiente (⌘→)")

                // Repeat
                Button {
                    store.repeatMode = store.repeatMode.next()
                } label: {
                    Image(systemName: store.repeatMode == .one ? "repeat.1" : "repeat")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(store.repeatMode == .off ? Color.secondary : BMTheme.accentBlueBright)
                        .frame(width: 26, height: 26)
                }
                .buttonStyle(.plain)
                .help("Repetir")
            }

            Spacer(minLength: 8)

            // Center: Authentic Apple Music LCD Now Playing Capsule
            lcdNowPlayingView
                .frame(minWidth: 280, idealWidth: 460, maxWidth: 540, minHeight: 42, maxHeight: 42)

            Spacer(minLength: 8)

            // Right: Volume + Sync + Queue Inspector + Expand Now Playing
            HStack(spacing: 10) {
                // Volume
                HStack(spacing: 6) {
                    Button {
                        store.toggleMute()
                    } label: {
                        Image(systemName: volumeSymbol)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(.secondary)
                            .frame(width: 18)
                    }
                    .buttonStyle(.plain)
                    .help("Silenciar / Sonido")

                    Slider(
                        value: Binding(
                            get: { store.isMuted ? 0 : store.volume },
                            set: { newVal in
                                store.volume = newVal
                                store.isMuted = newVal <= 0.001
                            }
                        ),
                        in: 0...1
                    )
                    .controlSize(.mini)
                    .tint(BMTheme.accentBlueBright)
                    .frame(width: 78)
                }

                // Active downloads pill or Offline indicator
                if !store.downloadProgress.isEmpty {
                    HStack(spacing: 4) {
                        ProgressView()
                            .controlSize(.mini)
                        Text("\(store.downloadProgress.count)")
                            .font(.system(size: 11, weight: .semibold, design: .monospaced))
                            .foregroundStyle(BMTheme.accentGreen)
                    }
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(BMTheme.accentGreen.opacity(0.14), in: Capsule())
                    .help("Descargando al caché local")
                } else if store.isOfflineMode {
                    Label("Offline", systemImage: "wifi.slash")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.orange)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(.orange.opacity(0.15), in: Capsule())
                }

                // Sync Google Drive button
                if !store.isOfflineMode {
                    Button {
                        store.triggerDriveSync()
                    } label: {
                        Group {
                            if store.isSyncingDrive || store.isLoadingLibrary {
                                ProgressView().controlSize(.mini)
                            } else {
                                Image(systemName: "arrow.triangle.2.circlepath")
                                    .font(.system(size: 13, weight: .medium))
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .frame(width: 26, height: 26)
                    }
                    .buttonStyle(.plain)
                    .disabled(store.isSyncingDrive)
                    .help("Sincronizar Google Drive (⌘⇧R)")
                }

                // Expand Fullscreen Atmospheric Now Playing
                if store.currentTrack != nil {
                    Button {
                        withAnimation(.spring(response: 0.32, dampingFraction: 0.86)) {
                            store.showNowPlayingOverlay.toggle()
                        }
                    } label: {
                        Image(systemName: "arrow.up.left.and.arrow.down.right")
                            .font(.system(size: 12.5, weight: .medium))
                            .foregroundStyle(store.showNowPlayingOverlay ? BMTheme.accentBlueBright : .secondary)
                            .frame(width: 26, height: 26)
                            .background(
                                store.showNowPlayingOverlay
                                    ? BMTheme.accentBlue.opacity(0.18)
                                    : Color.clear,
                                in: RoundedRectangle(cornerRadius: 6, style: .continuous)
                            )
                    }
                    .buttonStyle(.plain)
                    .help("Reproductor en grande (⌘⇧F)")
                }

                // Apple Music Right-Side Queue Inspector Toggle
                Button {
                    withAnimation(.easeInOut(duration: 0.2)) {
                        store.showQueueInspector.toggle()
                    }
                } label: {
                    Image(systemName: "list.bullet")
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(store.showQueueInspector ? .white : .secondary)
                        .frame(width: 28, height: 26)
                        .background(
                            store.showQueueInspector
                                ? BMTheme.accentBlue
                                : Color.clear,
                            in: RoundedRectangle(cornerRadius: 6, style: .continuous)
                        )
                }
                .buttonStyle(.plain)
                .help("Mostrar cola A continuación (⌘U)")
            }
        }
        .padding(.horizontal, 14)
        .frame(height: 52)
        .background(.ultraThinMaterial)
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(BMTheme.hairline)
                .frame(height: 1)
        }
    }

    private var lcdNowPlayingView: some View {
        let track = store.currentTrack
        let duration = max(audio.duration, 0)
        let position = isScrubbing ? scrubValue : audio.currentTime
        let progress = duration > 0 ? min(1, max(0, position / duration)) : 0

        return ZStack(alignment: .bottom) {
            HStack(spacing: 10) {
                if let track {
                    // Clickable Square Artwork -> opens full Now Playing view
                    Button {
                        withAnimation(.spring(response: 0.32, dampingFraction: 0.86)) {
                            store.showNowPlayingOverlay = true
                        }
                    } label: {
                        ArtworkView(track: track, size: 34, cornerRadius: 5, shadowRadius: 2)
                            .overlay {
                                if isHoveringLCD {
                                    RoundedRectangle(cornerRadius: 5, style: .continuous)
                                        .fill(.black.opacity(0.35))
                                        .overlay(
                                            Image(systemName: "arrow.up.left.and.arrow.down.right")
                                                .font(.system(size: 11, weight: .bold))
                                                .foregroundStyle(.white)
                                        )
                                }
                            }
                    }
                    .buttonStyle(.plain)
                    .help("Ver portada y reproductor en grande")

                    VStack(spacing: 1) {
                        HStack(spacing: 5) {
                            Text(track.title)
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(.primary)
                                .lineLimit(1)
                            if store.cachedTrackIds.contains(track.id) {
                                Image(systemName: "bolt.fill")
                                    .font(.system(size: 9))
                                    .foregroundStyle(BMTheme.accentGreen)
                                    .help("Reproduciendo desde caché local (0 KB)")
                            }
                        }

                        HStack(spacing: 4) {
                            Text(track.displayArtist)
                                .font(.system(size: 11))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                            if !track.album.isEmpty {
                                Text("—")
                                    .font(.system(size: 10))
                                    .foregroundStyle(.tertiary)
                                Text(track.album)
                                    .font(.system(size: 11))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                        }
                    }
                    .frame(maxWidth: .infinity)

                    // Right LCD quick actions (Elapsed / Favorite)
                    HStack(spacing: 6) {
                        if isHoveringLCD || isScrubbing {
                            Text("\(Formatters.duration(seconds: position)) / \(Formatters.duration(seconds: duration))")
                                .font(.system(size: 10, weight: .medium, design: .monospaced))
                                .foregroundStyle(.secondary)
                                .fixedSize()
                        }

                        Button {
                            store.toggleFavorite(track: track)
                        } label: {
                            Image(systemName: track.isFavorite ? "heart.fill" : "heart")
                                .font(.system(size: 12.5))
                                .foregroundStyle(track.isFavorite ? BMTheme.accentGreen : .secondary)
                        }
                        .buttonStyle(.plain)
                        .help("Favorito")
                    }
                    .padding(.trailing, 8)
                } else {
                    HStack(spacing: 8) {
                        SaenzEmblemView(size: 22)
                        Text("Black Music")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .padding(.leading, 4)
            .padding(.bottom, track != nil ? 3 : 0)

            // Signature Apple Music hairline scrubber along the bottom edge of the LCD capsule
            if track != nil && duration > 0 {
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Rectangle()
                            .fill(.white.opacity(0.10))
                            .frame(height: isHoveringLCD || isScrubbing ? 4 : 2.5)

                        Rectangle()
                            .fill(
                                LinearGradient(
                                    colors: [BMTheme.accentBlue, BMTheme.accentGreen],
                                    startPoint: .leading,
                                    endPoint: .trailing
                                )
                            )
                            .frame(width: max(0, geo.size.width * progress), height: isHoveringLCD || isScrubbing ? 4 : 2.5)
                    }
                    .frame(maxHeight: .infinity, alignment: .bottom)
                    .contentShape(Rectangle())
                    .gesture(
                        DragGesture(minimumDistance: 0)
                            .onChanged { val in
                                isScrubbing = true
                                let frac = min(1, max(0, val.location.x / max(1, geo.size.width)))
                                scrubValue = frac * duration
                            }
                            .onEnded { val in
                                let frac = min(1, max(0, val.location.x / max(1, geo.size.width)))
                                let target = frac * duration
                                isScrubbing = false
                                audio.seek(to: target)
                            }
                    )
                }
                .frame(height: 10)
            }
        }
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .strokeBorder(.white.opacity(0.10), lineWidth: 0.75)
        )
        .onHover { hovering in
            withAnimation(.easeInOut(duration: 0.15)) {
                isHoveringLCD = hovering
            }
        }
    }

    private var volumeSymbol: String {
        if store.isMuted || store.volume <= 0.001 { return "speaker.slash.fill" }
        if store.volume < 0.35 { return "speaker.wave.1.fill" }
        if store.volume < 0.7 { return "speaker.wave.2.fill" }
        return "speaker.wave.3.fill"
    }

    private func toolbarIconButton(_ symbol: String, help: String, disabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(disabled ? .quaternary : .secondary)
                .frame(width: 24, height: 24)
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .help(help)
    }
}
