import AppKit
import Foundation
import SwiftUI

@MainActor
final class AppStore: ObservableObject {
    let cache = DiskCache()
    let audio = AudioPlayerEngine()

    private var api: ApiClient?
    private var playRequestSeq: UInt64 = 0
    private var activePlayTask: Task<Void, Never>?
    private var artworkInFlight = Set<String>()
    private var artworkMissing = Set<String>()

    // Auth & Session
    @Published var isBooting: Bool = false
    @Published var isAuthenticated: Bool = false
    @Published var isOfflineMode: Bool = false
    @Published var serverURLInput: String = "https://"
    @Published var usernameInput: String = ""
    @Published var passwordInput: String = ""
    @Published var rememberMeInput: Bool = true
    @Published var loggedInUser: String = ""
    @Published var connectedServerURL: String = ""
    @Published var authBusy: Bool = false
    @Published var authError: String?
    @Published var hasOfflineSnapshot: Bool = false

    // Navigation & UI
    @Published var route: AppRoute = .home
    @Published var backStack: [AppRoute] = []
    @Published var forwardStack: [AppRoute] = []
    @Published var searchQuery: String = ""
    @Published var downloadsTab: DownloadsTab = .tracks
    @Published var showQueueInspector: Bool = false
    @Published var showNowPlayingOverlay: Bool = false
    @Published var toast: ToastMessage?

    // Library Data
    @Published var tracks: [Track] = []
    @Published var playlists: [Playlist] = []
    @Published var playlistDetails: [String: PlaylistDetail] = [:]
    @Published var history: [HistoryItem] = []
    @Published var stats: LibraryStats = LibraryStats()
    @Published var isLoadingLibrary: Bool = false
    @Published var isSyncingDrive: Bool = false

    // Local Cache & Downloads
    @Published var cachedTrackIds: Set<String> = []
    @Published var cacheTotalBytes: UInt64 = 0
    @Published var downloadProgress: [String: Double] = [:]
    @Published var artworkImages: [String: NSImage] = [:]

    // Playback Queue
    @Published var queue: [Track] = []
    @Published var currentIndex: Int?
    @Published var shuffleEnabled: Bool = false
    @Published var repeatMode: RepeatMode = .off
    @Published var volume: Double = 0.85 {
        didSet {
            audio.volume = Float(volume)
            if volume > 0.001 && isMuted {
                isMuted = false
            }
        }
    }
    @Published var isMuted: Bool = false {
        didSet {
            audio.isMuted = isMuted
        }
    }
    private var previousVolume: Double = 0.85
    @Published var loadingTrackId: String?

    var currentTrack: Track? {
        guard let idx = currentIndex, queue.indices.contains(idx) else { return nil }
        return queue[idx]
    }

    var upNextTracks: [(index: Int, track: Track)] {
        guard let idx = currentIndex, idx + 1 < queue.count else { return [] }
        return ((idx + 1)..<queue.count).map { ($0, queue[$0]) }
    }

    var downloadedTracksCount: Int {
        tracks.reduce(0) { $0 + (cachedTrackIds.contains($1.id) ? 1 : 0) }
    }

    var favoriteTracksCount: Int {
        tracks.reduce(0) { $0 + ($1.isFavorite ? 1 : 0) }
    }

    var canGoBack: Bool { !backStack.isEmpty }
    var canGoForward: Bool { !forwardStack.isEmpty }

    init() {
        cachedTrackIds = cache.listCachedTrackIds()
        cacheTotalBytes = cache.totalAudioCacheBytes()
        hasOfflineSnapshot = cache.loadSnapshot() != nil

        if let sess = cache.loadSession() {
            if !sess.server_url.isEmpty {
                serverURLInput = sess.server_url
            }
            usernameInput = sess.username
        }

        audio.volume = Float(volume)
        audio.onTrackFinished = { [weak self] in
            self?.handleTrackFinished()
        }
        audio.onRemotePlayPause = { [weak self] in
            self?.togglePlayPause()
        }
        audio.onRemoteNext = { [weak self] in
            self?.nextTrack()
        }
        audio.onRemotePrevious = { [weak self] in
            self?.previousTrack()
        }

        bootstrapSessionIfAvailable()
    }

    // MARK: - Boot & Auth

    private func bootstrapSessionIfAvailable() {
        guard let sess = cache.loadSession(),
              !sess.server_url.isEmpty,
              let cname = sess.remember_cookie_name, !cname.isEmpty,
              let cval = sess.remember_cookie_value, !cval.isEmpty
        else { return }

        isBooting = true
        Task {
            do {
                let client = try ApiClient(rawServerURL: sess.server_url, persistedCookie: (cname, cval))
                let status = try await client.ownerStatus()
                if status.authenticated {
                    let uname = status.username ?? sess.username
                    let updated = await client.buildPersistedSession(username: uname)
                    cache.saveSession(updated)
                    self.api = client
                    self.loggedInUser = uname
                    self.connectedServerURL = sess.server_url
                    self.isAuthenticated = true
                    self.isOfflineMode = false
                    self.isBooting = false
                    await refreshLibrary()
                } else {
                    cache.clearSessionCookie()
                    self.isBooting = false
                    self.authError = "Tu sesión expiró. Inicia sesión nuevamente."
                }
            } catch {
                self.isBooting = false
                self.hasOfflineSnapshot = cache.loadSnapshot() != nil
                if self.hasOfflineSnapshot {
                    enterOfflineMode()
                } else {
                    self.authError = error.localizedDescription
                }
            }
        }
    }

    func login() {
        guard !authBusy else { return }
        let url = serverURLInput.trimmingCharacters(in: .whitespacesAndNewlines)
        let user = usernameInput.trimmingCharacters(in: .whitespacesAndNewlines)
        let pass = passwordInput
        let remember = rememberMeInput

        if url.isEmpty || url == "https://" {
            authError = "Ingresa la URL de tu servidor Black Music."
            return
        }
        if user.isEmpty || pass.isEmpty {
            authError = "Ingresa tu usuario y contraseña."
            return
        }

        authBusy = true
        authError = nil

        Task {
            do {
                let client = try ApiClient(rawServerURL: url, persistedCookie: nil)
                let status = try await client.login(username: user, password: pass, rememberMe: remember)
                guard status.authenticated else {
                    authBusy = false
                    authError = "No se pudo establecer la sesión."
                    return
                }
                let uname = status.username ?? user
                var persisted = await client.buildPersistedSession(username: uname)
                if !remember {
                    persisted.remember_cookie_name = nil
                    persisted.remember_cookie_value = nil
                }
                cache.saveSession(persisted)

                self.api = client
                self.loggedInUser = uname
                self.connectedServerURL = url
                self.passwordInput = ""
                self.authBusy = false
                self.isAuthenticated = true
                self.isOfflineMode = false
                showToast("Sesión iniciada correctamente.", isSuccess: true)
                await refreshLibrary()
            } catch {
                authBusy = false
                authError = error.localizedDescription
            }
        }
    }

    func enterOfflineMode() {
        guard let snap = cache.loadSnapshot() else { return }
        tracks = snap.tracks
        playlists = snap.playlists
        history = snap.history
        stats = snap.stats
        loggedInUser = snap.username
        isAuthenticated = true
        isOfflineMode = true
        isBooting = false
        authError = nil
        refreshCacheIndex()
        route = .downloads
        showToast("Modo sin conexión activo · Reproduciendo desde caché local.", isSuccess: true)
    }

    func logout() {
        activePlayTask?.cancel()
        audio.stop()
        let oldApi = api
        api = nil
        Task {
            await oldApi?.logout()
        }
        cache.clearSessionCookie()
        cache.clearSnapshot()
        isAuthenticated = false
        isOfflineMode = false
        hasOfflineSnapshot = false
        tracks = []
        playlists = []
        playlistDetails = [:]
        history = []
        queue = []
        currentIndex = nil
        showNowPlayingOverlay = false
        showQueueInspector = false
        passwordInput = ""
        route = .home
        backStack = []
        forwardStack = []
    }

    // MARK: - Navigation (Apple Music Back/Forward)

    func navigate(to next: AppRoute) {
        if route != next {
            backStack.append(route)
            if backStack.count > 40 { backStack.removeFirst() }
            forwardStack.removeAll()
            route = next
        }
        if case .playlist(let plId) = next {
            loadPlaylistDetailIfNeeded(id: plId)
        }
    }

    func goBack() {
        guard let prev = backStack.popLast() else { return }
        forwardStack.append(route)
        route = prev
    }

    func goForward() {
        guard let next = forwardStack.popLast() else { return }
        backStack.append(route)
        route = next
    }

    // MARK: - Library & Sync

    func refreshLibrary() async {
        guard let api, !isLoadingLibrary else { return }
        isLoadingLibrary = true
        defer { isLoadingLibrary = false }

        do {
            async let tracksReq = api.fetchAllTracks()
            async let playlistsReq = try? api.fetchPlaylists()
            async let historyReq = try? api.fetchHistory()
            async let statsReq = try? api.fetchStats()

            let loadedTracks = try await tracksReq
            let loadedPlaylists = await playlistsReq ?? []
            let loadedHistory = await historyReq ?? []
            let loadedStats = await statsReq ?? LibraryStats()

            // Persist any rotated remember-me cookie immediately
            let updatedSession = await api.buildPersistedSession(username: loggedInUser)
            cache.saveSession(updatedSession)

            tracks = loadedTracks
            playlists = loadedPlaylists
            history = loadedHistory
            stats = loadedStats

            cache.purgeTruncatedFiles(tracks: loadedTracks)
            refreshCacheIndex()

            let snap = OfflineSnapshot(
                saved_at_unix: UInt64(Date().timeIntervalSince1970),
                username: loggedInUser,
                tracks: loadedTracks,
                playlists: loadedPlaylists,
                history: loadedHistory,
                stats: loadedStats
            )
            cache.saveSnapshot(snap)
            hasOfflineSnapshot = true
        } catch let ApiError.http(code, msg) where code == 401 {
            // Session expired on server -> clear stale cookie and ask user to re-login
            cache.clearSessionCookie()
            isAuthenticated = false
            authError = "Tu sesión expiró (\(msg)). Inicia sesión nuevamente."
        } catch {
            showToast(error.localizedDescription, isError: true)
        }
    }

    func loadPlaylistDetailIfNeeded(id: String) {
        guard let api else { return }
        Task {
            if let detail = try? await api.fetchPlaylistDetail(id: id) {
                playlistDetails[id] = detail
            }
        }
    }

    func triggerDriveSync() {
        guard let api, !isSyncingDrive else { return }
        isSyncingDrive = true
        showToast("Sincronizando Google Drive en segundo plano...")

        Task {
            defer { isSyncingDrive = false }
            do {
                let status = try await api.triggerSync()
                showToast(
                    "Sincronización completa: \(status.filesFound) pistas (\(status.tracksAdded) nuevas).",
                    isSuccess: true
                )
                await refreshLibrary()
            } catch {
                showToast(error.localizedDescription, isError: true)
            }
        }
    }

    func toggleFavorite(track: Track) {
        guard let api else {
            showToast("Conéctate para modificar favoritos.", isError: true)
            return
        }
        Task {
            do {
                let updated = try await api.toggleFavorite(trackId: track.id)
                for i in tracks.indices where tracks[i].id == updated.id {
                    tracks[i].isFavorite = updated.isFavorite
                }
                for i in queue.indices where queue[i].id == updated.id {
                    queue[i].isFavorite = updated.isFavorite
                }
                for i in history.indices where history[i].track.id == updated.id {
                    history[i].track.isFavorite = updated.isFavorite
                }
                stats.totalFavorites = favoriteTracksCount
            } catch {
                showToast(error.localizedDescription, isError: true)
            }
        }
    }

    // MARK: - Playback & Queue

    func playList(_ list: [Track], startIndex: Int = 0, shuffle: Bool = false) {
        guard !list.isEmpty else { return }
        if shuffle {
            shuffleEnabled = true
            queue = list.shuffled()
            playQueueIndex(0)
        } else {
            shuffleEnabled = false
            queue = list
            let safeIdx = min(max(0, startIndex), list.count - 1)
            playQueueIndex(safeIdx)
        }
    }

    func playTrack(_ track: Track, in list: [Track]) {
        if currentTrack?.id == track.id {
            togglePlayPause()
            return
        }
        let idx = list.firstIndex(where: { $0.id == track.id }) ?? 0
        queue = list
        playQueueIndex(idx)
    }

    func enqueueNext(_ track: Track) {
        if queue.isEmpty {
            queue = [track]
            playQueueIndex(0)
            return
        }
        let insertAt = min((currentIndex ?? 0) + 1, queue.count)
        queue.insert(track, at: insertAt)
        showToast("«\(track.title)» agregada a continuación.", isSuccess: true)
    }

    func clearUpNext() {
        guard let idx = currentIndex, idx < queue.count else { return }
        if idx + 1 < queue.count {
            queue.removeSubrange((idx + 1)..<queue.count)
        }
    }

    func playQueueIndex(_ index: Int) {
        guard queue.indices.contains(index) else { return }
        let track = queue[index]
        currentIndex = index
        ensureArtwork(for: track)

        playRequestSeq &+= 1
        let reqId = playRequestSeq
        activePlayTask?.cancel()

        if let localURL = cache.findValidCachedAudio(trackId: track.id, expectedSizeBytes: track.sizeBytes) {
            loadingTrackId = nil
            let art = artworkImages[track.id] ?? cache.cachedArtworkImage(for: track.id)
            audio.play(fileURL: localURL, track: track, artwork: art)
            recordPlayAsync(track)
            return
        }
        refreshCacheIndex()

        if isOfflineMode {
            showToast("«\(track.title)» no está descargada en caché local.", isError: true)
            return
        }
        guard let api else { return }

        loadingTrackId = track.id
        downloadProgress[track.id] = 0.02

        activePlayTask = Task { [weak self] in
            guard let self else { return }
            do {
                let localURL = try await api.downloadTrackToCache(track: track, cache: cache) { [weak self] pct in
                    Task { @MainActor [weak self] in
                        self?.downloadProgress[track.id] = pct
                    }
                }
                downloadProgress.removeValue(forKey: track.id)
                refreshCacheIndex()
                if loadingTrackId == track.id {
                    loadingTrackId = nil
                }
                guard reqId == playRequestSeq, !Task.isCancelled else { return }
                let art = artworkImages[track.id] ?? cache.cachedArtworkImage(for: track.id)
                audio.play(fileURL: localURL, track: track, artwork: art)
                recordPlayAsync(track)
            } catch {
                if Task.isCancelled { return }
                downloadProgress.removeValue(forKey: track.id)
                if loadingTrackId == track.id {
                    loadingTrackId = nil
                }
                showToast(error.localizedDescription, isError: true)
            }
        }
    }

    private func recordPlayAsync(_ track: Track) {
        guard let api else { return }
        Task {
            await api.recordPlay(trackId: track.id, durationMs: track.durationMs)
        }
    }

    func togglePlayPause() {
        if currentTrack == nil, !tracks.isEmpty {
            playList(tracks, startIndex: 0, shuffle: false)
            return
        }
        audio.togglePlayPause()
    }

    func nextTrack() {
        guard !queue.isEmpty else { return }
        if let idx = currentIndex {
            if idx + 1 < queue.count {
                playQueueIndex(idx + 1)
            } else if repeatMode == .all {
                playQueueIndex(0)
            }
        } else {
            playQueueIndex(0)
        }
    }

    func previousTrack() {
        guard !queue.isEmpty else { return }
        if audio.currentTime > 3.0 {
            audio.seek(to: 0)
            return
        }
        if let idx = currentIndex {
            if idx > 0 {
                playQueueIndex(idx - 1)
            } else if repeatMode == .all {
                playQueueIndex(queue.count - 1)
            } else {
                audio.seek(to: 0)
            }
        } else {
            playQueueIndex(0)
        }
    }

    func toggleMute() {
        if isMuted {
            isMuted = false
            volume = max(0.1, previousVolume)
        } else {
            previousVolume = volume
            isMuted = true
        }
    }

    func adjustVolume(delta: Double) {
        let next = min(1.0, max(0.0, volume + delta))
        volume = next
        isMuted = next <= 0.001
    }

    private func handleTrackFinished() {
        if repeatMode == .one, let idx = currentIndex {
            playQueueIndex(idx)
        } else {
            nextTrack()
        }
    }

    // MARK: - Downloads & Cache

    func downloadTracksToCache(_ targets: [Track]) {
        guard let api else {
            showToast("Conéctate para descargar canciones.", isError: true)
            return
        }
        let pending = targets.filter {
            !cachedTrackIds.contains($0.id) && downloadProgress[$0.id] == nil
        }
        if pending.isEmpty {
            showToast("Todas estas canciones ya están en caché local.", isSuccess: true)
            return
        }

        for t in pending {
            downloadProgress[t.id] = 0.02
        }
        showToast(
            "Descargando \(pending.count) \(pending.count == 1 ? "canción" : "canciones") al caché local..."
        )

        Task { [weak self] in
            guard let self else { return }
            for track in pending {
                do {
                    _ = try await api.downloadTrackToCache(track: track, cache: cache) { [weak self] pct in
                        Task { @MainActor [weak self] in
                            self?.downloadProgress[track.id] = pct
                        }
                    }
                    downloadProgress.removeValue(forKey: track.id)
                    refreshCacheIndex()
                } catch {
                    downloadProgress.removeValue(forKey: track.id)
                    showToast(error.localizedDescription, isError: true)
                }
            }
        }
    }

    func removeFromCache(track: Track) {
        if cache.removeCachedAudio(trackId: track.id) {
            refreshCacheIndex()
            showToast("«\(track.title)» quitada del caché local.")
        }
    }

    func clearAllCache() {
        cache.clearAllMediaCache()
        artworkImages.removeAll()
        refreshCacheIndex()
        showToast("Caché local de audio y portadas vaciado.", isSuccess: true)
    }

    func refreshCacheIndex() {
        cachedTrackIds = cache.listCachedTrackIds()
        cacheTotalBytes = cache.totalAudioCacheBytes()
    }

    // MARK: - Artwork Loader

    func ensureArtwork(for track: Track) {
        if artworkImages[track.id] != nil || artworkInFlight.contains(track.id) || artworkMissing.contains(track.id) {
            return
        }
        if let local = cache.cachedArtworkImage(for: track.id) {
            artworkImages[track.id] = local
            if currentTrack?.id == track.id {
                audio.updateArtwork(local)
            }
            return
        }
        guard let api, artworkInFlight.count < 6 else { return }

        artworkInFlight.insert(track.id)
        Task {
            defer { artworkInFlight.remove(track.id) }
            if let data = await api.fetchArtworkData(track: track),
               let img = cache.saveArtworkData(data, for: track.id)
            {
                artworkImages[track.id] = img
                if currentTrack?.id == track.id {
                    audio.updateArtwork(img)
                }
            } else {
                artworkMissing.insert(track.id)
            }
        }
    }

    // MARK: - Grouped Queries

    func filteredTracks(onlyCached: Bool = false) -> [Track] {
        let q = TrackOrdering.normalizeSearch(searchQuery)
        let base = tracks.filter { t in
            if onlyCached && !cachedTrackIds.contains(t.id) { return false }
            if q.isEmpty { return true }
            let hay = TrackOrdering.normalizeSearch("\(t.title) \(t.artist) \(t.album) \(t.name)")
            return hay.contains(q)
        }
        return base.sorted {
            TrackOrdering.normalizeSearch($0.title) < TrackOrdering.normalizeSearch($1.title)
        }
    }

    func artistGroups(onlyCached: Bool = false) -> [ArtistGroup] {
        let q = TrackOrdering.normalizeSearch(searchQuery)
        var map: [String: [Track]] = [:]
        for t in tracks {
            if onlyCached && !cachedTrackIds.contains(t.id) { continue }
            let name = t.displayArtist
            if !q.isEmpty && !TrackOrdering.normalizeSearch(name).contains(q) { continue }
            map[name, default: []].append(t)
        }
        return map.keys.sorted { TrackOrdering.normalizeSearch($0) < TrackOrdering.normalizeSearch($1) }.compactMap { name in
            guard let list = map[name], !list.isEmpty else { return nil }
            let sorted = list.sorted { TrackOrdering.normalizeSearch($0.title) < TrackOrdering.normalizeSearch($1.title) }
            let albums = Set(sorted.map(\.displayAlbum))
            let cover = sorted.first(where: { $0.artworkUrl != nil }) ?? sorted[0]
            return ArtistGroup(name: name, tracks: sorted, albumCount: albums.count, coverTrack: cover)
        }
    }

    func albumGroups(onlyCached: Bool = false, artistFilter: String? = nil) -> [AlbumGroup] {
        let q = TrackOrdering.normalizeSearch(searchQuery)
        var map: [String: [Track]] = [:]
        for t in tracks {
            if onlyCached && !cachedTrackIds.contains(t.id) { continue }
            if let artistFilter, t.displayArtist != artistFilter { continue }
            let alb = t.displayAlbum
            if !q.isEmpty
                && !TrackOrdering.normalizeSearch(alb).contains(q)
                && !TrackOrdering.normalizeSearch(t.displayArtist).contains(q)
            {
                continue
            }
            map[alb, default: []].append(t)
        }
        return map.keys.sorted { TrackOrdering.normalizeSearch($0) < TrackOrdering.normalizeSearch($1) }.compactMap { alb in
            guard let list = map[alb], !list.isEmpty else { return nil }
            let ordered = list.sorted(by: TrackOrdering.compareAlbumTracks)
            let cover = ordered.first(where: { $0.artworkUrl != nil }) ?? ordered[0]
            let mainArtist = artistFilter ?? cover.displayArtist
            return AlbumGroup(name: alb, artist: mainArtist, tracks: ordered, coverTrack: cover)
        }
    }

    func tracksForArtist(_ artist: String, onlyCached: Bool = false) -> [Track] {
        tracks
            .filter { $0.displayArtist == artist && (!onlyCached || cachedTrackIds.contains($0.id)) }
            .sorted { TrackOrdering.normalizeSearch($0.title) < TrackOrdering.normalizeSearch($1.title) }
    }

    func tracksForAlbum(_ album: String, artistFilter: String? = nil, onlyCached: Bool = false) -> [Track] {
        tracks
            .filter { t in
                guard t.displayAlbum == album else { return false }
                if let af = artistFilter, t.displayArtist != af { return false }
                if onlyCached && !cachedTrackIds.contains(t.id) { return false }
                return true
            }
            .sorted(by: TrackOrdering.compareAlbumTracks)
    }

    // MARK: - Toasts

    func showToast(_ text: String, isError: Bool = false, isSuccess: Bool = false) {
        let msg = ToastMessage(text: text, isError: isError, isSuccess: isSuccess)
        toast = msg
        Task {
            try? await Task.sleep(nanoseconds: 4_200_000_000)
            if toast?.id == msg.id {
                withAnimation(.easeOut(duration: 0.25)) {
                    toast = nil
                }
            }
        }
    }
}
