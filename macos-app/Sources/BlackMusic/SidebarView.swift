import SwiftUI

struct SidebarView: View {
    @EnvironmentObject var store: AppStore

    var body: some View {
        VStack(spacing: 0) {
            // Native macOS Search Bar right in the sidebar (just like Apple Music macOS!)
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(.secondary)
                TextField("Buscar", text: $store.searchQuery)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13))
                    .onChange(of: store.searchQuery) { _, newValue in
                        if !newValue.isEmpty {
                            if case .home = store.route {
                                store.navigate(to: .songs)
                            }
                        }
                    }
                if !store.searchQuery.isEmpty {
                    Button {
                        store.searchQuery = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 12))
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 9)
            .padding(.vertical, 6)
            .background(.quaternary.opacity(0.65), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .strokeBorder(.white.opacity(0.08), lineWidth: 0.75)
            )
            .padding(.horizontal, 12)
            .padding(.top, 8)
            .padding(.bottom, 6)

            List(selection: sidebarSelection) {
                Section("Black Music") {
                    sidebarRow(title: "Inicio", symbol: "house.fill", route: .home, tint: BMTheme.accentBlueBright)
                    sidebarRow(title: "Recientes", symbol: "clock.fill", route: .recent, tint: BMTheme.accentBlueBright)
                }

                Section("Biblioteca") {
                    sidebarRow(title: "Artistas", symbol: "music.mic", route: .artists, tint: BMTheme.accentBlueBright)
                    sidebarRow(title: "Álbumes", symbol: "square.stack.fill", route: .albums, tint: BMTheme.accentBlueBright)
                    sidebarRow(title: "Canciones", symbol: "music.note", route: .songs, tint: BMTheme.accentBlueBright)
                    sidebarRow(
                        title: "Favoritos",
                        symbol: "heart.fill",
                        route: .favorites,
                        tint: BMTheme.accentBlueBright,
                        badge: store.favoriteTracksCount > 0 ? store.favoriteTracksCount : nil,
                        badgeColor: BMTheme.accentBlueLight
                    )
                    sidebarRow(
                        title: "Descargadas",
                        symbol: "arrow.down.circle.fill",
                        route: .downloads,
                        tint: BMTheme.accentGreen,
                        badge: store.downloadedTracksCount > 0 ? store.downloadedTracksCount : nil,
                        badgeColor: BMTheme.accentGreen
                    )
                }

                if !store.playlists.isEmpty {
                    Section("Playlists") {
                        ForEach(store.playlists) { pl in
                            HStack(spacing: 8) {
                                Image(systemName: "music.note.list")
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundStyle(BMTheme.color(hex: pl.coverColor))
                                    .frame(width: 18)
                                Text(pl.name)
                                    .font(.system(size: 13))
                                    .lineLimit(1)
                                Spacer()
                                Text("\(pl.trackCount)")
                                    .font(.system(size: 11, design: .monospaced))
                                    .foregroundStyle(.tertiary)
                            }
                            .tag(AppRoute.playlist(pl.id))
                        }
                    }
                }

                Section("Sistema") {
                    sidebarRow(title: "Ajustes y Caché", symbol: "gearshape.fill", route: .settings, tint: .secondary)
                }
            }
            .listStyle(.sidebar)
            .scrollContentBackground(.hidden)

            // Bottom subtle account strip
            Divider().opacity(0.35)
            HStack(spacing: 8) {
                let initials = String(store.loggedInUser.prefix(2)).uppercased()
                Text(initials.isEmpty ? "BM" : initials)
                    .font(.system(size: 10.5, weight: .bold, design: .monospaced))
                    .foregroundStyle(BMTheme.accentBlueLight)
                    .frame(width: 26, height: 26)
                    .background(BMTheme.accentBlue.opacity(0.22), in: RoundedRectangle(cornerRadius: 7, style: .continuous))

                VStack(alignment: .leading, spacing: 1) {
                    Text(store.loggedInUser)
                        .font(.system(size: 11.5, weight: .semibold))
                        .lineLimit(1)
                    Text(store.isOfflineMode ? "Modo Offline" : Formatters.bytes(store.cacheTotalBytes) + " en caché")
                        .font(.system(size: 10))
                        .foregroundStyle(store.isOfflineMode ? Color.orange : Color.secondary)
                        .lineLimit(1)
                }
                Spacer()
                Button {
                    store.logout()
                } label: {
                    Image(systemName: "rectangle.portrait.and.arrow.right")
                        .font(.system(size: 12))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .help("Cerrar sesión")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
        }
        .frame(minWidth: 210, idealWidth: 232, maxWidth: 268)
    }

    private var sidebarSelection: Binding<AppRoute?> {
        Binding(
            get: { canonicalSidebarRoute(store.route) },
            set: { newRoute in
                if let newRoute {
                    store.showNowPlayingOverlay = false
                    store.navigate(to: newRoute)
                }
            }
        )
    }

    private func canonicalSidebarRoute(_ route: AppRoute) -> AppRoute {
        switch route {
        case .artistDetail:
            return .artists
        case .albumDetail(_, _, let fromArtist):
            return fromArtist ? .artists : .albums
        case .downloadsArtistDetail, .downloadsAlbumDetail:
            return .downloads
        default:
            return route
        }
    }

    private func sidebarRow(
        title: String,
        symbol: String,
        route: AppRoute,
        tint: Color,
        badge: Int? = nil,
        badgeColor: Color = .secondary
    ) -> some View {
        HStack(spacing: 8) {
            Image(systemName: symbol)
                .font(.system(size: 13.5, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 18)
            Text(title)
                .font(.system(size: 13))
            Spacer()
            if let badge {
                Text("\(badge)")
                    .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                    .foregroundStyle(badgeColor)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 1.5)
                    .background(badgeColor.opacity(0.16), in: Capsule())
            }
        }
        .tag(route)
    }
}
