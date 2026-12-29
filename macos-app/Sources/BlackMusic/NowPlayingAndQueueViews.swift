import SwiftUI

// MARK: - Apple Music Right-Side Queue Inspector Drawer

struct QueueInspectorView: View {
    @EnvironmentObject var store: AppStore
    @ObservedObject var audio: AudioPlayerEngine
    @State private var tab: Int = 0 // 0 = A continuación, 1 = Historial

    var body: some View {
        VStack(spacing: 0) {
            // Segmented Header
            VStack(spacing: 10) {
                Picker("", selection: $tab) {
                    Text("A continuación").tag(0)
                    Text("Historial").tag(1)
                }
                .pickerStyle(.segmented)

                if tab == 0 && !store.upNextTracks.isEmpty {
                    HStack {
                        Text("\(store.upNextTracks.count) en cola")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(.secondary)
                        Spacer()
                        Button("Limpiar") {
                            store.clearUpNext()
                        }
                        .buttonStyle(.plain)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(BMTheme.accentBlueBright)
                    }
                }
            }
            .padding(14)

            Divider().opacity(0.35)

            ScrollView {
                LazyVStack(spacing: 4) {
                    if tab == 0 {
                        if let current = store.currentTrack {
                            Text("REPRODUCIENDO")
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(.tertiary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 12)
                                .padding(.top, 10)

                            queueRow(track: current, isCurrent: true) {
                                store.togglePlayPause()
                            }
                        }

                        if !store.upNextTracks.isEmpty {
                            Text("A CONTINUACIÓN")
                                .font(.system(size: 10, weight: .bold))
                                .foregroundStyle(.tertiary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 12)
                                .padding(.top, 12)

                            ForEach(store.upNextTracks, id: \.index) { item in
                                queueRow(track: item.track, isCurrent: false) {
                                    store.playQueueIndex(item.index)
                                }
                            }
                        } else if store.currentTrack == nil {
                            VStack(spacing: 8) {
                                Image(systemName: "list.bullet")
                                    .font(.system(size: 26))
                                    .foregroundStyle(.tertiary)
                                Text("La cola está vacía")
                                    .font(.system(size: 13, weight: .medium))
                                    .foregroundStyle(.secondary)
                            }
                            .padding(.top, 60)
                        }
                    } else {
                        if store.history.isEmpty {
                            Text("Sin historial reciente")
                                .font(.system(size: 13))
                                .foregroundStyle(.secondary)
                                .padding(.top, 60)
                        } else {
                            let allHistoryTracks = store.history.map(\.track)
                            ForEach(store.history) { item in
                                queueRow(track: item.track, isCurrent: store.currentTrack?.id == item.track.id) {
                                    store.playTrack(item.track, in: allHistoryTracks)
                                }
                            }
                        }
                    }
                }
                .padding(.vertical, 6)
            }
        }
        .frame(width: 288)
        .background(.ultraThinMaterial)
        .overlay(alignment: .leading) {
            Rectangle().fill(BMTheme.hairline).frame(width: 1)
        }
    }

    private func queueRow(track: Track, isCurrent: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 10) {
                ArtworkView(track: track, size: 38, cornerRadius: 6, shadowRadius: 2)
                VStack(alignment: .leading, spacing: 2) {
                    Text(track.title)
                        .font(.system(size: 12.5, weight: isCurrent ? .semibold : .medium))
                        .foregroundStyle(isCurrent ? BMTheme.accentBlueLight : .primary)
                        .lineLimit(1)
                    Text(track.displayArtist)
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer()
                if isCurrent {
                    EqualizerBarsView(isPlaying: audio.isPlaying)
                } else {
                    Text(Formatters.duration(ms: track.durationMs))
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(.tertiary)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(isCurrent ? BMTheme.accentBlue.opacity(0.16) : Color.clear)
            )
            .padding(.horizontal, 6)
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Full-Window Atmospheric Now Playing View

struct FullNowPlayingOverlay: View {
    @EnvironmentObject var store: AppStore
    @ObservedObject var audio: AudioPlayerEngine
    @State private var isScrubbing = false
    @State private var scrubVal: Double = 0

    var body: some View {
        if let track = store.currentTrack {
            let tint = BMTheme.seedColor(for: "\(track.artist)-\(track.album)")
            let duration = max(audio.duration, 0)
            let position = isScrubbing ? scrubVal : audio.currentTime

            ZStack {
                // Atmospheric blurred artwork & radial glow backdrop
                BMTheme.surfaceDeep.ignoresSafeArea()

                if let art = store.artworkImages[track.id] {
                    Image(nsImage: art)
                        .resizable()
                        .aspectRatio(contentMode: .fill)
                        .blur(radius: 90)
                        .opacity(0.32)
                        .ignoresSafeArea()
                }

                RadialGradient(
                    colors: [tint.opacity(0.42), .clear],
                    center: .topLeading,
                    startRadius: 40,
                    endRadius: 560
                )
                .ignoresSafeArea()

                VStack(spacing: 0) {
                    // Top Bar
                    HStack {
                        Button {
                            withAnimation(.spring(response: 0.3, dampingFraction: 0.88)) {
                                store.showNowPlayingOverlay = false
                            }
                        } label: {
                            Label("Minimizar", systemImage: "chevron.down")
                                .font(.system(size: 13, weight: .semibold))
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.regular)

                        Spacer()

                        if store.cachedTrackIds.contains(track.id) {
                            Label("Caché local · 0 KB", systemImage: "bolt.fill")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(BMTheme.accentGreen)
                                .padding(.horizontal, 11)
                                .padding(.vertical, 5)
                                .background(BMTheme.accentGreen.opacity(0.14), in: Capsule())
                        }
                    }
                    .padding(.horizontal, 28)
                    .padding(.top, 20)

                    Spacer()

                    HStack(spacing: 48) {
                        // Left Stage: Large Artwork + Controls
                        VStack(spacing: 22) {
                            ArtworkView(track: track, size: 320, cornerRadius: 16, shadowRadius: 28)

                            VStack(spacing: 5) {
                                Text(track.title)
                                    .font(.system(size: 24, weight: .bold))
                                    .multilineTextAlignment(.center)
                                    .lineLimit(2)

                                HStack(spacing: 6) {
                                    Button {
                                        store.showNowPlayingOverlay = false
                                        store.navigate(to: .artistDetail(track.displayArtist))
                                    } label: {
                                        Text(track.displayArtist)
                                            .font(.system(size: 15, weight: .medium))
                                            .foregroundStyle(BMTheme.accentBlueLight)
                                    }
                                    .buttonStyle(.plain)

                                    if !track.album.isEmpty {
                                        Text("·").foregroundStyle(.tertiary)
                                        Button {
                                            store.showNowPlayingOverlay = false
                                            store.navigate(to: .albumDetail(album: track.displayAlbum, artist: nil, fromArtist: false))
                                        } label: {
                                            Text(track.album)
                                                .font(.system(size: 15))
                                                .foregroundStyle(.secondary)
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                            .frame(maxWidth: 400)

                            // Scrubber
                            VStack(spacing: 4) {
                                Slider(
                                    value: Binding(
                                        get: { position },
                                        set: { val in
                                            isScrubbing = true
                                            scrubVal = val
                                        }
                                    ),
                                    in: 0...max(duration, 1),
                                    onEditingChanged: { editing in
                                        if !editing {
                                            isScrubbing = false
                                            audio.seek(to: scrubVal)
                                        }
                                    }
                                )
                                .tint(BMTheme.accentBlueBright)
                                .disabled(duration <= 0)

                                HStack {
                                    Text(Formatters.duration(seconds: position))
                                    Spacer()
                                    Text(Formatters.duration(seconds: duration))
                                }
                                .font(.system(size: 11, design: .monospaced))
                                .foregroundStyle(.secondary)
                            }
                            .frame(maxWidth: 390)

                            // Transport Buttons
                            HStack(spacing: 24) {
                                Button {
                                    store.shuffleEnabled.toggle()
                                } label: {
                                    Image(systemName: "shuffle")
                                        .font(.system(size: 16, weight: .semibold))
                                        .foregroundStyle(store.shuffleEnabled ? BMTheme.accentGreen : .secondary)
                                }
                                .buttonStyle(.plain)

                                Button {
                                    store.previousTrack()
                                } label: {
                                    Image(systemName: "backward.fill")
                                        .font(.system(size: 24))
                                }
                                .buttonStyle(.plain)

                                Button {
                                    store.togglePlayPause()
                                } label: {
                                    Image(systemName: audio.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                                        .font(.system(size: 54))
                                        .foregroundStyle(.white)
                                        .shadow(color: BMTheme.accentBlue.opacity(0.5), radius: 14)
                                }
                                .buttonStyle(.plain)

                                Button {
                                    store.nextTrack()
                                } label: {
                                    Image(systemName: "forward.fill")
                                        .font(.system(size: 24))
                                }
                                .buttonStyle(.plain)

                                Button {
                                    store.repeatMode = store.repeatMode.next()
                                } label: {
                                    Image(systemName: store.repeatMode == .one ? "repeat.1" : "repeat")
                                        .font(.system(size: 16, weight: .semibold))
                                        .foregroundStyle(store.repeatMode == .off ? .secondary : BMTheme.accentGreen)
                                }
                                .buttonStyle(.plain)

                                Button {
                                    store.toggleFavorite(track: track)
                                } label: {
                                    Image(systemName: track.isFavorite ? "heart.fill" : "heart")
                                        .font(.system(size: 18))
                                        .foregroundStyle(track.isFavorite ? BMTheme.accentGreen : .secondary)
                                }
                                .buttonStyle(.plain)
                            }
                        }

                        // Right Stage: Translucent Up Next Queue Card
                        VStack(alignment: .leading, spacing: 12) {
                            Text("A continuación (\(store.upNextTracks.count))")
                                .font(.system(size: 16, weight: .bold))

                            if store.upNextTracks.isEmpty {
                                Text("No hay más canciones en cola.")
                                    .font(.system(size: 13))
                                    .foregroundStyle(.secondary)
                                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
                            } else {
                                ScrollView {
                                    LazyVStack(spacing: 4) {
                                        ForEach(store.upNextTracks, id: \.index) { item in
                                            Button {
                                                store.playQueueIndex(item.index)
                                            } label: {
                                                HStack(spacing: 10) {
                                                    ArtworkView(track: item.track, size: 38, cornerRadius: 6, shadowRadius: 2)
                                                    VStack(alignment: .leading, spacing: 2) {
                                                        Text(item.track.title)
                                                            .font(.system(size: 13, weight: .medium))
                                                            .lineLimit(1)
                                                        Text(item.track.displayArtist)
                                                            .font(.system(size: 11.5))
                                                            .foregroundStyle(.secondary)
                                                            .lineLimit(1)
                                                    }
                                                    Spacer()
                                                    Text(Formatters.duration(ms: item.track.durationMs))
                                                        .font(.system(size: 11, design: .monospaced))
                                                        .foregroundStyle(.tertiary)
                                                }
                                                .padding(.horizontal, 8)
                                                .padding(.vertical, 5)
                                                .contentShape(Rectangle())
                                            }
                                            .buttonStyle(.plain)
                                        }
                                    }
                                }
                            }
                        }
                        .padding(18)
                        .frame(width: 340, height: 470)
                        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 18, style: .continuous)
                                .strokeBorder(.white.opacity(0.12), lineWidth: 1)
                        )
                    }
                    .padding(.horizontal, 36)

                    Spacer()
                }
            }
            .transition(.opacity)
        }
    }
}

// MARK: - Native macOS Login Screen

struct LoginView: View {
    @EnvironmentObject var store: AppStore

    var body: some View {
        ZStack {
            BMTheme.surfaceDeep.ignoresSafeArea()

            RadialGradient(
                colors: [BMTheme.accentBlue.opacity(0.24), .clear],
                center: .topLeading,
                startRadius: 20,
                endRadius: 520
            )
            .ignoresSafeArea()

            RadialGradient(
                colors: [BMTheme.accentGreen.opacity(0.12), .clear],
                center: .bottomTrailing,
                startRadius: 20,
                endRadius: 460
            )
            .ignoresSafeArea()

            VStack(spacing: 22) {
                VStack(spacing: 10) {
                    SaenzEmblemView(size: 62)
                    Text("Black Music")
                        .font(.system(size: 26, weight: .bold))
                    Text("Reproductor nativo de macOS · SwiftUI + CoreAudio")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(BMTheme.accentGreen)
                }

                if store.isBooting {
                    VStack(spacing: 12) {
                        ProgressView()
                        Text("Restaurando sesión privada (30 días)...")
                            .font(.system(size: 13))
                            .foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 32)
                } else {
                    VStack(alignment: .leading, spacing: 14) {
                        VStack(alignment: .leading, spacing: 5) {
                            Text("Servidor").font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary)
                            TextField("https://tu-dominio.com", text: $store.serverURLInput)
                                .textFieldStyle(.roundedBorder)
                                .controlSize(.large)
                        }

                        VStack(alignment: .leading, spacing: 5) {
                            Text("Usuario").font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary)
                            TextField("usuario@dominio.com", text: $store.usernameInput)
                                .textFieldStyle(.roundedBorder)
                                .controlSize(.large)
                        }

                        VStack(alignment: .leading, spacing: 5) {
                            Text("Contraseña").font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary)
                            SecureField("••••••••••••", text: $store.passwordInput)
                                .textFieldStyle(.roundedBorder)
                                .controlSize(.large)
                                .onSubmit { store.login() }
                        }

                        Toggle("Recordar sesión por 30 días", isOn: $store.rememberMeInput)
                            .font(.system(size: 12.5))

                        if let err = store.authError {
                            Text(err)
                                .font(.system(size: 12))
                                .foregroundStyle(.red)
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(.red.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
                        }

                        Button {
                            store.login()
                        } label: {
                            HStack {
                                if store.authBusy {
                                    ProgressView().controlSize(.small)
                                }
                                Text(store.authBusy ? "Conectando..." : "Iniciar sesión")
                                    .font(.system(size: 13.5, weight: .semibold))
                            }
                            .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(BMTheme.accentBlue)
                        .controlSize(.large)
                        .disabled(store.authBusy)
                        .keyboardShortcut(.defaultAction)

                        if store.hasOfflineSnapshot {
                            Button {
                                store.enterOfflineMode()
                            } label: {
                                Label("Abrir en Modo Sin Conexión", systemImage: "wifi.slash")
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.large)
                        }
                    }
                }
            }
            .padding(32)
            .frame(width: 400)
            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .strokeBorder(.white.opacity(0.14), lineWidth: 1)
            )
            .shadow(color: .black.opacity(0.45), radius: 24, y: 12)
        }
    }
}

// MARK: - Native macOS Grouped Settings View

struct SettingsView: View {
    @EnvironmentObject var store: AppStore

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            Text("Ajustes y Caché")
                .font(.system(size: 30, weight: .bold))

            Divider().opacity(0.35)

            Form {
                Section("Servidor y Google Drive") {
                    LabeledContent("Servidor") {
                        Text(store.connectedServerURL.isEmpty ? store.serverURLInput : store.connectedServerURL)
                            .foregroundStyle(.secondary)
                    }
                    LabeledContent("Cuenta") {
                        Text(store.loggedInUser)
                            .foregroundStyle(.secondary)
                    }
                    LabeledContent("Biblioteca") {
                        Text("\(store.tracks.count) pistas · \(store.stats.totalArtists) artistas · \(store.stats.totalAlbums) álbumes")
                            .foregroundStyle(.secondary)
                    }
                    if !store.isOfflineMode {
                        HStack {
                            Button {
                                store.triggerDriveSync()
                            } label: {
                                Label(store.isSyncingDrive ? "Sincronizando..." : "Sincronizar Google Drive", systemImage: "arrow.triangle.2.circlepath")
                            }
                            .disabled(store.isSyncingDrive)

                            Button {
                                Task { await store.refreshLibrary() }
                            } label: {
                                Label("Recargar catálogo", systemImage: "arrow.clockwise")
                            }
                            .disabled(store.isLoadingLibrary)
                        }
                    }
                }

                Section("Caché local en disco (Ahorro de ancho de banda)") {
                    LabeledContent("Canciones en caché") {
                        Text("\(store.downloadedTracksCount) pistas")
                            .foregroundStyle(BMTheme.accentGreen)
                    }
                    LabeledContent("Espacio ocupado") {
                        Text(Formatters.bytes(store.cacheTotalBytes))
                            .font(.system(.body, design: .monospaced))
                    }
                    LabeledContent("Carpeta local") {
                        Text(store.cache.rootDir.path)
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(.secondary)
                            .textSelection(.enabled)
                    }
                    HStack {
                        Button("Abrir carpeta en Finder") {
                            NSWorkspace.shared.open(store.cache.rootDir)
                        }
                        Spacer()
                        Button("Vaciar caché local", role: .destructive) {
                            store.clearAllCache()
                        }
                        .disabled(store.cacheTotalBytes == 0)
                    }
                }

                Section("Sesión") {
                    Button("Cerrar sesión en este Mac", role: .destructive) {
                        store.logout()
                    }
                }
            }
            .formStyle(.grouped)
            .scrollContentBackground(.hidden)
            .frame(maxWidth: 680)
        }
    }
}
