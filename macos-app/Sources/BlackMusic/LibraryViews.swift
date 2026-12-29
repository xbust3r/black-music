import SwiftUI

// MARK: - Main Content Router

struct MainContentView: View {
    @EnvironmentObject var store: AppStore
    @ObservedObject var audio: AudioPlayerEngine

    var body: some View {
        ZStack(alignment: .top) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    switch store.route {
                    case .home:
                        HomeView(audio: audio)
                    case .recent:
                        RecentView(audio: audio)
                    case .songs:
                        SongsView(audio: audio)
                    case .artists:
                        ArtistsCatalogView(onlyCached: false)
                    case .artistDetail(let artist):
                        ArtistDetailView(artist: artist, onlyCached: false, audio: audio)
                    case .albums:
                        AlbumsCatalogView(onlyCached: false)
                    case .albumDetail(let album, let artist, let fromArtist):
                        AlbumDetailView(album: album, artistFilter: artist, fromArtist: fromArtist, onlyCached: false, audio: audio)
                    case .favorites:
                        FavoritesView(audio: audio)
                    case .downloads:
                        DownloadsHubView(audio: audio)
                    case .downloadsArtistDetail(let artist):
                        ArtistDetailView(artist: artist, onlyCached: true, audio: audio)
                    case .downloadsAlbumDetail(let album):
                        AlbumDetailView(album: album, artistFilter: nil, fromArtist: false, onlyCached: true, audio: audio)
                    case .playlist(let id):
                        PlaylistView(playlistId: id, audio: audio)
                    case .settings:
                        SettingsView()
                    }
                }
                .padding(.horizontal, 28)
                .padding(.top, 22)
                .padding(.bottom, 36)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(BMTheme.surfaceDeep)

            // Floating macOS Toast Notification
            if let toast = store.toast {
                HStack(spacing: 8) {
                    Image(systemName: toast.isError ? "exclamationmark.triangle.fill" : (toast.isSuccess ? "checkmark.circle.fill" : "info.circle.fill"))
                        .foregroundStyle(toast.isError ? Color.red : (toast.isSuccess ? BMTheme.accentGreen : BMTheme.accentBlueBright))
                    Text(toast.text)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(.primary)
                    Button {
                        store.toast = nil
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(.regularMaterial, in: Capsule())
                .overlay(Capsule().strokeBorder(.white.opacity(0.14), lineWidth: 1))
                .shadow(color: .black.opacity(0.35), radius: 14, y: 6)
                .padding(.top, 12)
                .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
    }
}

// MARK: - Home View (Apple Music "Inicio")

struct HomeView: View {
    @EnvironmentObject var store: AppStore
    @ObservedObject var audio: AudioPlayerEngine

    var body: some View {
        VStack(alignment: .leading, spacing: 26) {
            // Display Header
            HStack(alignment: .lastTextBaseline) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Inicio")
                        .font(.system(size: 32, weight: .bold))
                    Text("Hola, \(store.loggedInUser)")
                        .font(.system(size: 13))
                        .foregroundStyle(.secondary)
                }
                Spacer()
                if !store.tracks.isEmpty {
                    HStack(spacing: 10) {
                        Button {
                            store.playList(store.tracks, startIndex: 0, shuffle: false)
                        } label: {
                            Label("Reproducir", systemImage: "play.fill")
                                .font(.system(size: 13, weight: .semibold))
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(BMTheme.accentBlue)
                        .controlSize(.large)

                        Button {
                            store.playList(store.tracks, startIndex: 0, shuffle: true)
                        } label: {
                            Label("Aleatorio", systemImage: "shuffle")
                                .font(.system(size: 13, weight: .semibold))
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.large)
                    }
                }
            }

            Divider().opacity(0.35)

            // Quick Access Bento Strip
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 14), count: 5), spacing: 14) {
                HomeStatTile(title: "Artistas", value: "\(store.stats.totalArtists)", subtitle: "Discografías", symbol: "music.mic", color: BMTheme.accentBlueBright) {
                    store.navigate(to: .artists)
                }
                HomeStatTile(title: "Álbumes", value: "\(store.stats.totalAlbums)", subtitle: "Por n.º de pista", symbol: "square.stack.fill", color: BMTheme.accentBlueLight) {
                    store.navigate(to: .albums)
                }
                HomeStatTile(title: "Descargadas", value: "\(store.downloadedTracksCount)", subtitle: "0 KB de tráfico", symbol: "arrow.down.circle.fill", color: BMTheme.accentGreen) {
                    store.navigate(to: .downloads)
                }
                HomeStatTile(title: "Favoritos", value: "\(store.favoriteTracksCount)", subtitle: "Tus elegidas", symbol: "heart.fill", color: BMTheme.accentGreen) {
                    store.navigate(to: .favorites)
                }
                HomeStatTile(title: "Recientes", value: "\(store.history.count)", subtitle: "Historial", symbol: "clock.fill", color: BMTheme.accentBlueLight) {
                    store.navigate(to: .recent)
                }
            }

            // Apple Music Horizontal Albums Shelf
            let featuredAlbums = Array(store.albumGroups().prefix(12))
            if !featuredAlbums.isEmpty {
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Text("Álbumes en tu biblioteca")
                            .font(.system(size: 19, weight: .bold))
                        Spacer()
                        Button("Ver todos") {
                            store.navigate(to: .albums)
                        }
                        .buttonStyle(.plain)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(BMTheme.accentBlueBright)
                    }

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(alignment: .top, spacing: 18) {
                            ForEach(featuredAlbums) { album in
                                AppleAlbumGridCard(
                                    album: album,
                                    width: 158,
                                    accent: BMTheme.accentBlue,
                                    onOpen: {
                                        store.navigate(to: .albumDetail(album: album.name, artist: nil, fromArtist: false))
                                    },
                                    onPlay: {
                                        store.playList(album.tracks, startIndex: 0, shuffle: false)
                                    }
                                )
                            }
                        }
                        .padding(.vertical, 4)
                    }
                }
            }

            // Recently Played Track List
            VStack(alignment: .leading, spacing: 12) {
                Text("Escuchado recientemente")
                    .font(.system(size: 19, weight: .bold))

                let recentTracks = Array(store.history.prefix(15)).map(\.track)
                if recentTracks.isEmpty {
                    Text("Reproduce cualquier canción de tu Biblioteca para ver tu historial aquí.")
                        .font(.system(size: 13))
                        .foregroundStyle(.secondary)
                        .padding(.vertical, 12)
                } else {
                    TrackTableView(
                        tracks: recentTracks,
                        showTrackNumber: false,
                        allowRemoveCache: false,
                        artistContext: nil,
                        audio: audio
                    )
                }
            }
        }
    }
}

struct HomeStatTile: View {
    let title: String
    let value: String
    let subtitle: String
    let symbol: String
    let color: Color
    let action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text(title)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(.secondary)
                    Spacer()
                    Image(systemName: symbol)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(color)
                }
                Text(value)
                    .font(.system(size: 24, weight: .bold, design: .rounded))
                    .foregroundStyle(.primary)
                Text(subtitle)
                    .font(.system(size: 11))
                    .foregroundStyle(.tertiary)
                    .lineLimit(1)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(hovered ? BMTheme.surfaceHover : BMTheme.surfaceCard)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(hovered ? color.opacity(0.45) : BMTheme.hairline, lineWidth: 0.75)
            )
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
    }
}

// MARK: - Songs, Favorites & Recent Views

struct SongsView: View {
    @EnvironmentObject var store: AppStore
    @ObservedObject var audio: AudioPlayerEngine

    var body: some View {
        let list = store.filteredTracks()
        VStack(alignment: .leading, spacing: 18) {
            HStack(alignment: .lastTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Canciones")
                        .font(.system(size: 30, weight: .bold))
                    Text("\(list.count) canciones")
                        .font(.system(size: 13))
                        .foregroundStyle(.secondary)
                }
                Spacer()
                if !list.isEmpty {
                    HStack(spacing: 10) {
                        Button {
                            store.playList(list, startIndex: 0, shuffle: false)
                        } label: {
                            Label("Reproducir", systemImage: "play.fill")
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(BMTheme.accentBlue)

                        Button {
                            store.playList(list, startIndex: 0, shuffle: true)
                        } label: {
                            Label("Aleatorio", systemImage: "shuffle")
                        }
                        .buttonStyle(.bordered)
                    }
                }
            }
            Divider().opacity(0.35)
            TrackTableView(tracks: list, showTrackNumber: false, allowRemoveCache: false, artistContext: nil, audio: audio)
        }
    }
}

struct FavoritesView: View {
    @EnvironmentObject var store: AppStore
    @ObservedObject var audio: AudioPlayerEngine

    var body: some View {
        let list = store.filteredTracks().filter(\.isFavorite)
        VStack(alignment: .leading, spacing: 18) {
            HStack(alignment: .lastTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Favoritos")
                        .font(.system(size: 30, weight: .bold))
                    Text("\(list.count) canciones favoritas")
                        .font(.system(size: 13))
                        .foregroundStyle(.secondary)
                }
                Spacer()
                if !list.isEmpty {
                    HStack(spacing: 10) {
                        Button {
                            store.playList(list, startIndex: 0, shuffle: false)
                        } label: {
                            Label("Reproducir", systemImage: "play.fill")
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(BMTheme.accentBlue)

                        Button {
                            store.playList(list, startIndex: 0, shuffle: true)
                        } label: {
                            Label("Aleatorio", systemImage: "shuffle")
                        }
                        .buttonStyle(.bordered)
                    }
                }
            }
            Divider().opacity(0.35)
            if list.isEmpty {
                emptyState(symbol: "heart", title: "Aún no tienes favoritos", subtitle: "Haz clic en el corazón de cualquier canción para guardarla aquí.")
            } else {
                TrackTableView(tracks: list, showTrackNumber: false, allowRemoveCache: false, artistContext: nil, audio: audio)
            }
        }
    }
}

struct RecentView: View {
    @EnvironmentObject var store: AppStore
    @ObservedObject var audio: AudioPlayerEngine

    var body: some View {
        let list = store.history.map(\.track)
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Recientes")
                    .font(.system(size: 30, weight: .bold))
                Text("\(list.count) reproducciones recientes")
                    .font(.system(size: 13))
                    .foregroundStyle(.secondary)
            }
            Divider().opacity(0.35)
            if list.isEmpty {
                emptyState(symbol: "clock", title: "Sin historial todavía", subtitle: "Tus canciones reproducidas aparecerán aquí automáticamente.")
            } else {
                TrackTableView(tracks: list, showTrackNumber: false, allowRemoveCache: false, artistContext: nil, audio: audio)
            }
        }
    }
}

// MARK: - Artists Catalog & Artist Detail (with Discografía!)

struct ArtistsCatalogView: View {
    @EnvironmentObject var store: AppStore
    let onlyCached: Bool

    private let columns = [GridItem(.adaptive(minimum: 158, maximum: 195), spacing: 22)]

    var body: some View {
        let groups = store.artistGroups(onlyCached: onlyCached)
        VStack(alignment: .leading, spacing: 18) {
            if !onlyCached {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Artistas")
                        .font(.system(size: 30, weight: .bold))
                    Text("\(groups.count) artistas")
                        .font(.system(size: 13))
                        .foregroundStyle(.secondary)
                }
                Divider().opacity(0.35)
            }

            if groups.isEmpty {
                emptyState(symbol: "music.mic", title: "No se encontraron artistas", subtitle: "Prueba con otro término de búsqueda o sincroniza tu Google Drive.")
            } else {
                LazyVGrid(columns: columns, spacing: 24) {
                    ForEach(groups) { artist in
                        AppleArtistGridCard(
                            artist: artist,
                            accent: onlyCached ? BMTheme.accentGreen : BMTheme.accentBlue,
                            onOpen: {
                                if onlyCached {
                                    store.navigate(to: .downloadsArtistDetail(artist.name))
                                } else {
                                    store.navigate(to: .artistDetail(artist.name))
                                }
                            },
                            onPlay: {
                                store.playList(artist.tracks, startIndex: 0, shuffle: false)
                            }
                        )
                    }
                }
            }
        }
    }
}

struct AppleArtistGridCard: View {
    let artist: ArtistGroup
    let accent: Color
    let onOpen: () -> Void
    let onPlay: () -> Void
    @State private var hovered = false

    var body: some View {
        VStack(spacing: 10) {
            ZStack(alignment: .bottomTrailing) {
                ArtworkView(track: artist.coverTrack, size: 152, circular: true, shadowRadius: hovered ? 12 : 6)
                    .scaleEffect(hovered ? 1.02 : 1.0)
                    .animation(.easeOut(duration: 0.16), value: hovered)

                if hovered {
                    Button(action: onPlay) {
                        Image(systemName: "play.fill")
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(accent == BMTheme.accentGreen ? .black : .white)
                            .frame(width: 38, height: 38)
                            .background(accent, in: Circle())
                            .shadow(color: .black.opacity(0.4), radius: 8, y: 3)
                    }
                    .buttonStyle(.plain)
                    .padding(6)
                    .transition(.scale.combined(with: .opacity))
                }
            }

            VStack(spacing: 2) {
                Text(artist.name)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                Text("\(artist.albumCount) \(artist.albumCount == 1 ? "álbum" : "álbumes") · \(artist.tracks.count) pistas")
                    .font(.system(size: 11.5))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
        .contentShape(Rectangle())
        .onTapGesture(perform: onOpen)
        .onHover { hovering in
            withAnimation(.easeInOut(duration: 0.14)) {
                hovered = hovering
            }
        }
    }
}

struct ArtistDetailView: View {
    @EnvironmentObject var store: AppStore
    let artist: String
    let onlyCached: Bool
    @ObservedObject var audio: AudioPlayerEngine

    private let albumCols = [GridItem(.adaptive(minimum: 156, maximum: 190), spacing: 20)]

    var body: some View {
        let tracks = store.tracksForArtist(artist, onlyCached: onlyCached)
        let albums = store.albumGroups(onlyCached: onlyCached, artistFilter: artist)

        VStack(alignment: .leading, spacing: 24) {
            // Apple Music Hero Banner
            if let cover = tracks.first {
                HStack(spacing: 24) {
                    ArtworkView(track: cover, size: 150, circular: true, shadowRadius: 14)

                    VStack(alignment: .leading, spacing: 6) {
                        Text(onlyCached ? "ARTISTA DESCARGADO" : "ARTISTA")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(onlyCached ? BMTheme.accentGreen : BMTheme.accentBlueBright)
                        Text(artist)
                            .font(.system(size: 34, weight: .bold))
                            .lineLimit(2)
                        Text("\(albums.count) \(albums.count == 1 ? "álbum" : "álbumes") · \(tracks.count) canciones")
                            .font(.system(size: 13.5))
                            .foregroundStyle(.secondary)

                        HStack(spacing: 10) {
                            Button {
                                store.playList(tracks, startIndex: 0, shuffle: false)
                            } label: {
                                Label("Reproducir", systemImage: "play.fill")
                                    .font(.system(size: 13, weight: .semibold))
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(onlyCached ? BMTheme.accentGreen : BMTheme.accentBlue)
                            .controlSize(.large)

                            Button {
                                store.playList(tracks, startIndex: 0, shuffle: true)
                            } label: {
                                Label("Aleatorio", systemImage: "shuffle")
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.large)

                            if !store.isOfflineMode && !onlyCached {
                                Button {
                                    store.downloadTracksToCache(tracks)
                                } label: {
                                    Label("Descargar todo", systemImage: "arrow.down.circle")
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.large)
                            }
                        }
                        .padding(.top, 8)
                    }
                    Spacer()
                }
            }

            Divider().opacity(0.35)

            // Discography Grid (clickable albums!)
            if !albums.isEmpty {
                VStack(alignment: .leading, spacing: 14) {
                    Text("Discografía (\(albums.count))")
                        .font(.system(size: 20, weight: .bold))

                    LazyVGrid(columns: albumCols, spacing: 22) {
                        ForEach(albums) { album in
                            AppleAlbumGridCard(
                                album: album,
                                width: 162,
                                accent: onlyCached ? BMTheme.accentGreen : BMTheme.accentBlue,
                                onOpen: {
                                    if onlyCached {
                                        store.navigate(to: .downloadsAlbumDetail(album.name))
                                    } else {
                                        store.navigate(to: .albumDetail(album: album.name, artist: artist, fromArtist: true))
                                    }
                                },
                                onPlay: {
                                    store.playList(album.tracks, startIndex: 0, shuffle: false)
                                }
                            )
                        }
                    }
                }
            }

            // All Songs by Artist
            VStack(alignment: .leading, spacing: 12) {
                Text("Todas las canciones")
                    .font(.system(size: 20, weight: .bold))
                TrackTableView(
                    tracks: tracks,
                    showTrackNumber: false,
                    allowRemoveCache: onlyCached,
                    artistContext: artist,
                    audio: audio
                )
            }
        }
    }
}

// MARK: - Albums Catalog & Apple Music Split-Header Album Detail

struct AlbumsCatalogView: View {
    @EnvironmentObject var store: AppStore
    let onlyCached: Bool

    private let columns = [GridItem(.adaptive(minimum: 162, maximum: 196), spacing: 22)]

    var body: some View {
        let albums = store.albumGroups(onlyCached: onlyCached)
        VStack(alignment: .leading, spacing: 18) {
            if !onlyCached {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Álbumes")
                        .font(.system(size: 30, weight: .bold))
                    Text("\(albums.count) álbumes")
                        .font(.system(size: 13))
                        .foregroundStyle(.secondary)
                }
                Divider().opacity(0.35)
            }

            if albums.isEmpty {
                emptyState(symbol: "square.stack", title: "No se encontraron álbumes", subtitle: "Prueba otro filtro o sincroniza tu biblioteca.")
            } else {
                LazyVGrid(columns: columns, spacing: 24) {
                    ForEach(albums) { album in
                        AppleAlbumGridCard(
                            album: album,
                            width: 166,
                            accent: onlyCached ? BMTheme.accentGreen : BMTheme.accentBlue,
                            onOpen: {
                                if onlyCached {
                                    store.navigate(to: .downloadsAlbumDetail(album.name))
                                } else {
                                    store.navigate(to: .albumDetail(album: album.name, artist: nil, fromArtist: false))
                                }
                            },
                            onPlay: {
                                store.playList(album.tracks, startIndex: 0, shuffle: false)
                            }
                        )
                    }
                }
            }
        }
    }
}

/// Borderless Apple Music macOS album card: crisp cover art + floating hover Play pill + clean caption below.
struct AppleAlbumGridCard: View {
    let album: AlbumGroup
    let width: CGFloat
    let accent: Color
    let onOpen: () -> Void
    let onPlay: () -> Void
    @State private var hovered = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ZStack(alignment: .bottomLeading) {
                ArtworkView(track: album.coverTrack, size: width, cornerRadius: 10, shadowRadius: hovered ? 12 : 6)

                if hovered {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(.black.opacity(0.18))
                        .frame(width: width, height: width)

                    Button(action: onPlay) {
                        Image(systemName: "play.fill")
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(.white)
                            .frame(width: 34, height: 34)
                            .background(.ultraThinMaterial, in: Circle())
                            .overlay(Circle().strokeBorder(.white.opacity(0.25), lineWidth: 0.75))
                            .shadow(color: .black.opacity(0.45), radius: 6, y: 2)
                    }
                    .buttonStyle(.plain)
                    .padding(10)
                    .transition(.scale(scale: 0.88).combined(with: .opacity))
                }
            }
            .frame(width: width, height: width)

            VStack(alignment: .leading, spacing: 2) {
                Text(album.name)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                Text(album.artist)
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            .frame(width: width, alignment: .leading)
        }
        .contentShape(Rectangle())
        .onTapGesture(perform: onOpen)
        .onHover { hovering in
            withAnimation(.easeInOut(duration: 0.14)) {
                hovered = hovering
            }
        }
    }
}

struct AlbumDetailView: View {
    @EnvironmentObject var store: AppStore
    let album: String
    let artistFilter: String?
    let fromArtist: Bool
    let onlyCached: Bool
    @ObservedObject var audio: AudioPlayerEngine

    var body: some View {
        let tracks = store.tracksForAlbum(album, artistFilter: artistFilter, onlyCached: onlyCached)
        let mainArtist = artistFilter ?? tracks.first?.displayArtist ?? "Artista desconocido"
        let totalMs = tracks.compactMap(\.durationMs).reduce(0, +)

        VStack(alignment: .leading, spacing: 22) {
            if let cover = tracks.first {
                // Classic Apple Music Split Album Header
                HStack(alignment: .bottom, spacing: 26) {
                    ArtworkView(track: cover, size: 215, cornerRadius: 12, shadowRadius: 18)

                    VStack(alignment: .leading, spacing: 6) {
                        Text(album)
                            .font(.system(size: 28, weight: .bold))
                            .lineLimit(2)

                        Button {
                            if onlyCached {
                                store.navigate(to: .downloadsArtistDetail(mainArtist))
                            } else {
                                store.navigate(to: .artistDetail(mainArtist))
                            }
                        } label: {
                            Text(mainArtist)
                                .font(.system(size: 18, weight: .medium))
                                .foregroundStyle(BMTheme.accentBlueBright)
                        }
                        .buttonStyle(.plain)

                        Text("\(tracks.count) \(tracks.count == 1 ? "canción" : "canciones")\(totalMs > 0 ? " · \(Formatters.duration(ms: totalMs))" : "")")
                            .font(.system(size: 12.5))
                            .foregroundStyle(.secondary)
                            .padding(.top, 2)

                        Spacer().frame(height: 12)

                        HStack(spacing: 10) {
                            Button {
                                store.playList(tracks, startIndex: 0, shuffle: false)
                            } label: {
                                Label("Reproducir", systemImage: "play.fill")
                                    .font(.system(size: 13, weight: .semibold))
                                    .frame(minWidth: 104)
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(onlyCached ? BMTheme.accentGreen : BMTheme.accentBlue)
                            .controlSize(.large)

                            Button {
                                store.playList(tracks, startIndex: 0, shuffle: true)
                            } label: {
                                Label("Aleatorio", systemImage: "shuffle")
                                    .frame(minWidth: 96)
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.large)

                            if !store.isOfflineMode && !onlyCached {
                                Button {
                                    store.downloadTracksToCache(tracks)
                                } label: {
                                    Label("Descargar", systemImage: "arrow.down.circle")
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.large)
                            }
                        }
                    }
                    Spacer()
                }
            }

            Divider().opacity(0.35)

            TrackTableView(
                tracks: tracks,
                showTrackNumber: true,
                allowRemoveCache: onlyCached,
                artistContext: artistFilter,
                audio: audio
            )
        }
    }
}

// MARK: - Downloads Hub (Descargadas / Offline)

struct DownloadsHubView: View {
    @EnvironmentObject var store: AppStore
    @ObservedObject var audio: AudioPlayerEngine

    var body: some View {
        let cachedTracks = store.filteredTracks(onlyCached: true)
        VStack(alignment: .leading, spacing: 20) {
            HStack(alignment: .center, spacing: 18) {
                ZStack {
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .fill(BMTheme.accentGreen.opacity(0.16))
                        .frame(width: 60, height: 60)
                    Image(systemName: "arrow.down.circle.fill")
                        .font(.system(size: 28))
                        .foregroundStyle(BMTheme.accentGreen)
                }

                VStack(alignment: .leading, spacing: 3) {
                    Text("CACHÉ NATIVO EN DISCO · 0 KB DE TRÁFICO")
                        .font(.system(size: 10.5, weight: .bold))
                        .foregroundStyle(BMTheme.accentGreen)
                    Text("Descargadas")
                        .font(.system(size: 28, weight: .bold))
                    Text("\(cachedTracks.count) canciones guardadas · \(Formatters.bytes(store.cacheTotalBytes))")
                        .font(.system(size: 13))
                        .foregroundStyle(.secondary)
                }

                Spacer()

                if !cachedTracks.isEmpty {
                    HStack(spacing: 10) {
                        Button {
                            store.playList(cachedTracks, startIndex: 0, shuffle: false)
                        } label: {
                            Label("Reproducir", systemImage: "play.fill")
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(BMTheme.accentGreen)

                        Button {
                            store.playList(cachedTracks, startIndex: 0, shuffle: true)
                        } label: {
                            Label("Aleatorio", systemImage: "shuffle")
                        }
                        .buttonStyle(.bordered)
                    }
                }
            }

            // Native macOS Segmented Picker
            Picker("", selection: $store.downloadsTab) {
                ForEach(DownloadsTab.allCases) { tab in
                    Text(tab.rawValue).tag(tab)
                }
            }
            .pickerStyle(.segmented)
            .frame(maxWidth: 320)

            Divider().opacity(0.35)

            if cachedTracks.isEmpty {
                emptyState(
                    symbol: "arrow.down.circle",
                    title: "Aún no tienes canciones descargadas",
                    subtitle: "Reproduce cualquier canción o descarga un álbum completo para escucharlo sin gastar datos ni conexión."
                )
            } else {
                switch store.downloadsTab {
                case .tracks:
                    TrackTableView(tracks: cachedTracks, showTrackNumber: false, allowRemoveCache: true, artistContext: nil, audio: audio)
                case .artists:
                    ArtistsCatalogView(onlyCached: true)
                case .albums:
                    AlbumsCatalogView(onlyCached: true)
                }
            }
        }
    }
}

// MARK: - Playlist View

struct PlaylistView: View {
    @EnvironmentObject var store: AppStore
    let playlistId: String
    @ObservedObject var audio: AudioPlayerEngine

    var body: some View {
        if let detail = store.playlistDetails[playlistId] {
            let tracks = detail.tracks.map(\.track)
            VStack(alignment: .leading, spacing: 20) {
                HStack(alignment: .bottom, spacing: 22) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .fill(BMTheme.color(hex: detail.coverColor).gradient)
                            .frame(width: 170, height: 170)
                        Image(systemName: "music.note.list")
                            .font(.system(size: 54, weight: .semibold))
                            .foregroundStyle(.white.opacity(0.85))
                    }
                    .shadow(color: .black.opacity(0.35), radius: 14, y: 6)

                    VStack(alignment: .leading, spacing: 6) {
                        Text("PLAYLIST")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(BMTheme.color(hex: detail.coverColor))
                        Text(detail.name)
                            .font(.system(size: 30, weight: .bold))
                        if !detail.description.isEmpty {
                            Text(detail.description)
                                .font(.system(size: 13))
                                .foregroundStyle(.secondary)
                        }
                        Text("\(tracks.count) canciones")
                            .font(.system(size: 12.5))
                            .foregroundStyle(.secondary)

                        HStack(spacing: 10) {
                            Button {
                                store.playList(tracks, startIndex: 0, shuffle: false)
                            } label: {
                                Label("Reproducir", systemImage: "play.fill")
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(BMTheme.accentBlue)
                            .controlSize(.large)

                            Button {
                                store.playList(tracks, startIndex: 0, shuffle: true)
                            } label: {
                                Label("Aleatorio", systemImage: "shuffle")
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.large)

                            if !store.isOfflineMode {
                                Button {
                                    store.downloadTracksToCache(tracks)
                                } label: {
                                    Label("Descargar", systemImage: "arrow.down.circle")
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.large)
                            }
                        }
                        .padding(.top, 8)
                    }
                    Spacer()
                }
                Divider().opacity(0.35)
                TrackTableView(tracks: tracks, showTrackNumber: false, allowRemoveCache: false, artistContext: nil, audio: audio)
            }
        } else {
            HStack(spacing: 10) {
                ProgressView().controlSize(.small)
                Text("Cargando playlist...")
                    .foregroundStyle(.secondary)
            }
            .padding(.top, 40)
            .onAppear {
                store.loadPlaylistDetailIfNeeded(id: playlistId)
            }
        }
    }
}

// MARK: - Apple Music Striped Track Table with Native Right-Click Context Menu

struct TrackTableView: View {
    @EnvironmentObject var store: AppStore
    let tracks: [Track]
    let showTrackNumber: Bool
    let allowRemoveCache: Bool
    let artistContext: String?
    @ObservedObject var audio: AudioPlayerEngine

    var body: some View {
        let discs: Set<Int> = showTrackNumber
            ? Set(tracks.compactMap { TrackOrdering.getPosition(for: $0).discNumber })
            : []
        let multiDisc = discs.count > 1

        LazyVStack(spacing: 0) {
            // Subtle Column Header
            HStack(spacing: 12) {
                Text("#")
                    .frame(width: 30, alignment: .center)
                Text("Canción")
                    .frame(maxWidth: .infinity, alignment: .leading)
                if !showTrackNumber {
                    Text("Álbum")
                        .frame(width: 210, alignment: .leading)
                }
                Text("Duración")
                    .frame(width: 112, alignment: .trailing)
            }
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(.tertiary)
            .padding(.horizontal, 12)
            .padding(.bottom, 8)

            Divider().opacity(0.3)

            ForEach(Array(tracks.enumerated()), id: \.offset) { idx, track in
                let pos = TrackOrdering.getPosition(for: track)
                let curDisc = pos.discNumber ?? 1
                let prevDisc = idx > 0 ? (TrackOrdering.getPosition(for: tracks[idx - 1]).discNumber ?? 1) : -1

                if multiDisc && curDisc != prevDisc {
                    HStack(spacing: 6) {
                        Image(systemName: "opticaldisc")
                            .font(.system(size: 11))
                        Text("Disco \(curDisc)")
                            .font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(BMTheme.accentBlueLight)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 12)
                    .padding(.top, 14)
                    .padding(.bottom, 6)
                }

                TrackRowView(
                    track: track,
                    index: idx,
                    displayNumber: showTrackNumber ? (pos.trackNumber ?? (idx + 1)) : (idx + 1),
                    showAlbumColumn: !showTrackNumber,
                    allowRemoveCache: allowRemoveCache,
                    artistContext: artistContext,
                    isStriped: idx % 2 == 1,
                    audio: audio,
                    onPlay: {
                        store.playTrack(track, in: tracks)
                    }
                )
            }
        }
    }
}

struct TrackRowView: View {
    @EnvironmentObject var store: AppStore
    let track: Track
    let index: Int
    let displayNumber: Int
    let showAlbumColumn: Bool
    let allowRemoveCache: Bool
    let artistContext: String?
    let isStriped: Bool
    @ObservedObject var audio: AudioPlayerEngine
    let onPlay: () -> Void

    @State private var hovered = false

    var body: some View {
        let isActive = store.currentTrack?.id == track.id
        let isCached = store.cachedTrackIds.contains(track.id)
        let progress = store.downloadProgress[track.id]

        HStack(spacing: 12) {
            // Column 1: Track Number / Hover Play / Live Equalizer
            ZStack {
                if isActive && !hovered {
                    EqualizerBarsView(isPlaying: audio.isPlaying, color: BMTheme.accentBlueBright)
                } else if hovered {
                    Button(action: onPlay) {
                        Image(systemName: isActive && audio.isPlaying ? "pause.fill" : "play.fill")
                            .font(.system(size: 12, weight: .bold))
                            .foregroundStyle(BMTheme.accentBlueBright)
                    }
                    .buttonStyle(.plain)
                } else {
                    Text("\(displayNumber)")
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(isActive ? BMTheme.accentBlueBright : .secondary)
                }
            }
            .frame(width: 30, alignment: .center)

            // Column 2: Artwork (if not inside album detail) + Title + Artist
            HStack(spacing: 10) {
                if showAlbumColumn {
                    ArtworkView(track: track, size: 36, cornerRadius: 5, shadowRadius: 2)
                }
                VStack(alignment: .leading, spacing: 1.5) {
                    Text(track.title)
                        .font(.system(size: 13, weight: isActive ? .semibold : .medium))
                        .foregroundStyle(isActive ? BMTheme.accentBlueLight : .primary)
                        .lineLimit(1)
                    if showAlbumColumn || artistContext == nil {
                        Button {
                            store.navigate(to: .artistDetail(track.displayArtist))
                        } label: {
                            Text(track.displayArtist)
                                .font(.system(size: 11.5))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            // Column 3: Clickable Album
            if showAlbumColumn {
                Button {
                    store.navigate(to: .albumDetail(
                        album: track.displayAlbum,
                        artist: artistContext,
                        fromArtist: artistContext != nil
                    ))
                } label: {
                    Text(track.displayAlbum)
                        .font(.system(size: 12))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .frame(width: 210, alignment: .leading)
                }
                .buttonStyle(.plain)
            }

            // Column 4: Cache/Download + Favorite + Duration
            HStack(spacing: 10) {
                if let pct = progress {
                    Text("\(Int((pct * 100).rounded()))%")
                        .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(BMTheme.accentBlueBright)
                } else if isCached {
                    if allowRemoveCache && hovered {
                        Button {
                            store.removeFromCache(track: track)
                        } label: {
                            Image(systemName: "trash")
                                .font(.system(size: 11.5))
                                .foregroundStyle(.red.opacity(0.85))
                        }
                        .buttonStyle(.plain)
                        .help("Quitar del caché local")
                    }
                    Image(systemName: "bolt.fill")
                        .font(.system(size: 10))
                        .foregroundStyle(BMTheme.accentGreen)
                        .help("En caché local (0 KB)")
                } else if !store.isOfflineMode && hovered {
                    Button {
                        store.downloadTracksToCache([track])
                    } label: {
                        Image(systemName: "arrow.down.circle")
                            .font(.system(size: 13))
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                    .help("Descargar al caché local")
                }

                Button {
                    store.toggleFavorite(track: track)
                } label: {
                    Image(systemName: track.isFavorite ? "heart.fill" : "heart")
                        .font(.system(size: 12.5))
                        .foregroundStyle(
                            track.isFavorite
                                ? BMTheme.accentGreen
                                : (hovered ? Color.secondary : Color.clear)
                        )
                }
                .buttonStyle(.plain)
                .help("Favorito")

                Text(Formatters.duration(ms: track.durationMs))
                    .font(.system(size: 11.5, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .frame(width: 42, alignment: .trailing)
            }
            .frame(width: 112, alignment: .trailing)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, showAlbumColumn ? 6 : 8)
        .background(
            RoundedRectangle(cornerRadius: 7, style: .continuous)
                .fill(
                    isActive
                        ? BMTheme.accentBlue.opacity(0.16)
                        : (hovered
                            ? BMTheme.surfaceHover
                            : (isStriped ? Color(white: 1.0, opacity: 0.025) : Color.clear))
                )
        )
        .contentShape(Rectangle())
        .onTapGesture(count: 1, perform: onPlay)
        .onHover { hovered = $0 }
        // Native macOS Right-Click Context Menu!
        .contextMenu {
            Button {
                onPlay()
            } label: {
                Label(isActive && audio.isPlaying ? "Pausar" : "Reproducir", systemImage: isActive && audio.isPlaying ? "pause.fill" : "play.fill")
            }

            Button {
                store.enqueueNext(track)
            } label: {
                Label("Reproducir a continuación", systemImage: "text.insert")
            }

            Divider()

            Button {
                store.navigate(to: .artistDetail(track.displayArtist))
            } label: {
                Label("Ir al artista", systemImage: "music.mic")
            }

            Button {
                store.navigate(to: .albumDetail(album: track.displayAlbum, artist: nil, fromArtist: false))
            } label: {
                Label("Ir al álbum", systemImage: "square.stack")
            }

            Divider()

            Button {
                store.toggleFavorite(track: track)
            } label: {
                Label(track.isFavorite ? "Quitar de Favoritos" : "Agregar a Favoritos", systemImage: track.isFavorite ? "heart.slash" : "heart")
            }

            if isCached {
                Button(role: .destructive) {
                    store.removeFromCache(track: track)
                } label: {
                    Label("Quitar del caché local", systemImage: "trash")
                }
            } else if !store.isOfflineMode {
                Button {
                    store.downloadTracksToCache([track])
                } label: {
                    Label("Descargar al caché local", systemImage: "arrow.down.circle")
                }
            }
        }
    }
}

private func emptyState(symbol: String, title: String, subtitle: String) -> some View {
    VStack(spacing: 10) {
        Image(systemName: symbol)
            .font(.system(size: 36))
            .foregroundStyle(.tertiary)
        Text(title)
            .font(.system(size: 16, weight: .semibold))
        Text(subtitle)
            .font(.system(size: 13))
            .foregroundStyle(.secondary)
            .multilineTextAlignment(.center)
            .frame(maxWidth: 380)
    }
    .frame(maxWidth: .infinity)
    .padding(.vertical, 52)
}
