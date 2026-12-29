import Foundation

// MARK: - Backend API DTOs (camelCase JSON)

struct OwnerStatus: Codable, Sendable {
    var setupRequired: Bool = false
    var authenticated: Bool = false
    var username: String?
    var csrfToken: String?
    var rememberMe: Bool = false

    enum CodingKeys: String, CodingKey {
        case setupRequired, authenticated, username, csrfToken, rememberMe
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        setupRequired = try c.decodeIfPresent(Bool.self, forKey: .setupRequired) ?? false
        authenticated = try c.decodeIfPresent(Bool.self, forKey: .authenticated) ?? false
        username = try c.decodeIfPresent(String.self, forKey: .username)
        csrfToken = try c.decodeIfPresent(String.self, forKey: .csrfToken)
        rememberMe = try c.decodeIfPresent(Bool.self, forKey: .rememberMe) ?? false
    }
}

struct Track: Codable, Identifiable, Hashable, Sendable {
    let id: String
    var name: String = ""
    var title: String
    var artist: String = ""
    var album: String = ""
    var trackNumber: Int?
    var discNumber: Int?
    var mimeType: String = ""
    var sizeBytes: UInt64 = 0
    var durationMs: UInt64?
    var folderId: String = ""
    var folderPath: String = ""
    var isFavorite: Bool = false
    var playCount: UInt64 = 0
    var lastPlayedAt: String?
    var driveModifiedTime: String?
    var streamUrl: String = ""
    var artworkUrl: String?
    var createdAt: String = ""
    var updatedAt: String = ""

    var displayArtist: String {
        let trimmed = artist.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "Artista desconocido" : trimmed
    }

    var displayAlbum: String {
        let trimmed = album.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "Sin álbum" : trimmed
    }

    enum CodingKeys: String, CodingKey {
        case id, name, title, artist, album, trackNumber, discNumber
        case mimeType, sizeBytes, durationMs, folderId, folderPath
        case isFavorite, playCount, lastPlayedAt, driveModifiedTime
        case streamUrl, artworkUrl, createdAt, updatedAt
    }

    init(
        id: String,
        name: String = "",
        title: String,
        artist: String = "",
        album: String = "",
        trackNumber: Int? = nil,
        discNumber: Int? = nil,
        mimeType: String = "",
        sizeBytes: UInt64 = 0,
        durationMs: UInt64? = nil,
        folderId: String = "",
        folderPath: String = "",
        isFavorite: Bool = false,
        playCount: UInt64 = 0,
        lastPlayedAt: String? = nil,
        driveModifiedTime: String? = nil,
        streamUrl: String = "",
        artworkUrl: String? = nil,
        createdAt: String = "",
        updatedAt: String = ""
    ) {
        self.id = id
        self.name = name
        self.title = title
        self.artist = artist
        self.album = album
        self.trackNumber = trackNumber
        self.discNumber = discNumber
        self.mimeType = mimeType
        self.sizeBytes = sizeBytes
        self.durationMs = durationMs
        self.folderId = folderId
        self.folderPath = folderPath
        self.isFavorite = isFavorite
        self.playCount = playCount
        self.lastPlayedAt = lastPlayedAt
        self.driveModifiedTime = driveModifiedTime
        self.streamUrl = streamUrl
        self.artworkUrl = artworkUrl
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
        title = try c.decodeIfPresent(String.self, forKey: .title) ?? name
        artist = try c.decodeIfPresent(String.self, forKey: .artist) ?? ""
        album = try c.decodeIfPresent(String.self, forKey: .album) ?? ""
        trackNumber = try c.decodeIfPresent(Int.self, forKey: .trackNumber)
        discNumber = try c.decodeIfPresent(Int.self, forKey: .discNumber)
        mimeType = try c.decodeIfPresent(String.self, forKey: .mimeType) ?? ""
        sizeBytes = try c.decodeIfPresent(UInt64.self, forKey: .sizeBytes) ?? 0
        durationMs = try c.decodeIfPresent(UInt64.self, forKey: .durationMs)
        folderId = try c.decodeIfPresent(String.self, forKey: .folderId) ?? ""
        folderPath = try c.decodeIfPresent(String.self, forKey: .folderPath) ?? ""
        isFavorite = try c.decodeIfPresent(Bool.self, forKey: .isFavorite) ?? false
        playCount = try c.decodeIfPresent(UInt64.self, forKey: .playCount) ?? 0
        lastPlayedAt = try c.decodeIfPresent(String.self, forKey: .lastPlayedAt)
        driveModifiedTime = try c.decodeIfPresent(String.self, forKey: .driveModifiedTime)
        streamUrl = try c.decodeIfPresent(String.self, forKey: .streamUrl) ?? ""
        artworkUrl = try c.decodeIfPresent(String.self, forKey: .artworkUrl)
        createdAt = try c.decodeIfPresent(String.self, forKey: .createdAt) ?? ""
        updatedAt = try c.decodeIfPresent(String.self, forKey: .updatedAt) ?? ""
    }
}

struct TracksResponse: Codable, Sendable {
    var tracks: [Track] = []
    var total: Int = 0
    var limit: Int = 0
    var offset: Int = 0

    enum CodingKeys: String, CodingKey { case tracks, total, limit, offset }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        tracks = try c.decodeIfPresent([Track].self, forKey: .tracks) ?? []
        total = try c.decodeIfPresent(Int.self, forKey: .total) ?? tracks.count
        limit = try c.decodeIfPresent(Int.self, forKey: .limit) ?? 0
        offset = try c.decodeIfPresent(Int.self, forKey: .offset) ?? 0
    }
}

struct Playlist: Codable, Identifiable, Hashable, Sendable {
    let id: String
    var name: String
    var description: String = ""
    var coverColor: String = "#0066FF"
    var trackCount: Int = 0
    var totalDurationMs: UInt64 = 0
    var createdAt: String = ""
    var updatedAt: String = ""

    enum CodingKeys: String, CodingKey {
        case id, name, description, coverColor, trackCount, totalDurationMs, createdAt, updatedAt
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
        description = try c.decodeIfPresent(String.self, forKey: .description) ?? ""
        coverColor = try c.decodeIfPresent(String.self, forKey: .coverColor) ?? "#0066FF"
        trackCount = try c.decodeIfPresent(Int.self, forKey: .trackCount) ?? 0
        totalDurationMs = try c.decodeIfPresent(UInt64.self, forKey: .totalDurationMs) ?? 0
        createdAt = try c.decodeIfPresent(String.self, forKey: .createdAt) ?? ""
        updatedAt = try c.decodeIfPresent(String.self, forKey: .updatedAt) ?? ""
    }
}

struct PlaylistsResponse: Codable, Sendable {
    var playlists: [Playlist] = []
}

struct PlaylistTrackItem: Codable, Hashable, Sendable {
    var position: Int = 0
    var addedAt: String = ""
    var track: Track

    enum CodingKeys: String, CodingKey { case position, addedAt, track }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        position = try c.decodeIfPresent(Int.self, forKey: .position) ?? 0
        addedAt = try c.decodeIfPresent(String.self, forKey: .addedAt) ?? ""
        track = try c.decode(Track.self, forKey: .track)
    }
}

struct PlaylistDetail: Codable, Identifiable, Sendable {
    let id: String
    var name: String
    var description: String = ""
    var coverColor: String = "#0066FF"
    var trackCount: Int = 0
    var totalDurationMs: UInt64 = 0
    var tracks: [PlaylistTrackItem] = []

    enum CodingKeys: String, CodingKey {
        case id, name, description, coverColor, trackCount, totalDurationMs, tracks
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
        description = try c.decodeIfPresent(String.self, forKey: .description) ?? ""
        coverColor = try c.decodeIfPresent(String.self, forKey: .coverColor) ?? "#0066FF"
        trackCount = try c.decodeIfPresent(Int.self, forKey: .trackCount) ?? 0
        totalDurationMs = try c.decodeIfPresent(UInt64.self, forKey: .totalDurationMs) ?? 0
        tracks = try c.decodeIfPresent([PlaylistTrackItem].self, forKey: .tracks) ?? []
    }
}

struct HistoryItem: Codable, Identifiable, Hashable, Sendable {
    var historyId: UInt64 = 0
    var playedAt: String = ""
    var track: Track

    var id: String { "\(historyId)-\(track.id)-\(playedAt)" }

    enum CodingKeys: String, CodingKey { case historyId, playedAt, track }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        historyId = try c.decodeIfPresent(UInt64.self, forKey: .historyId) ?? 0
        playedAt = try c.decodeIfPresent(String.self, forKey: .playedAt) ?? ""
        track = try c.decode(Track.self, forKey: .track)
    }
}

struct HistoryResponse: Codable, Sendable {
    var history: [HistoryItem] = []
}

struct LibraryStats: Codable, Sendable {
    var totalTracks: Int = 0
    var totalFavorites: Int = 0
    var totalPlaylists: Int = 0
    var totalArtists: Int = 0
    var totalAlbums: Int = 0
    var totalSizeBytes: UInt64 = 0
    var totalDurationMs: UInt64 = 0
    var lastSyncAt: String?

    init() {}

    enum CodingKeys: String, CodingKey {
        case totalTracks, totalFavorites, totalPlaylists, totalArtists
        case totalAlbums, totalSizeBytes, totalDurationMs, lastSyncAt
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        totalTracks = try c.decodeIfPresent(Int.self, forKey: .totalTracks) ?? 0
        totalFavorites = try c.decodeIfPresent(Int.self, forKey: .totalFavorites) ?? 0
        totalPlaylists = try c.decodeIfPresent(Int.self, forKey: .totalPlaylists) ?? 0
        totalArtists = try c.decodeIfPresent(Int.self, forKey: .totalArtists) ?? 0
        totalAlbums = try c.decodeIfPresent(Int.self, forKey: .totalAlbums) ?? 0
        totalSizeBytes = try c.decodeIfPresent(UInt64.self, forKey: .totalSizeBytes) ?? 0
        totalDurationMs = try c.decodeIfPresent(UInt64.self, forKey: .totalDurationMs) ?? 0
        lastSyncAt = try c.decodeIfPresent(String.self, forKey: .lastSyncAt)
    }
}

struct SyncStatus: Codable, Sendable {
    var status: String = ""
    var folderName: String?
    var foldersScanned: Int = 0
    var filesFound: Int = 0
    var tracksAdded: Int = 0
    var tracksUpdated: Int = 0
    var tracksRemoved: Int = 0
    var lastSyncAt: String?
    var error: String?

    enum CodingKeys: String, CodingKey {
        case status, folderName, foldersScanned, filesFound
        case tracksAdded, tracksUpdated, tracksRemoved, lastSyncAt, error
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        status = try c.decodeIfPresent(String.self, forKey: .status) ?? ""
        folderName = try c.decodeIfPresent(String.self, forKey: .folderName)
        foldersScanned = try c.decodeIfPresent(Int.self, forKey: .foldersScanned) ?? 0
        filesFound = try c.decodeIfPresent(Int.self, forKey: .filesFound) ?? 0
        tracksAdded = try c.decodeIfPresent(Int.self, forKey: .tracksAdded) ?? 0
        tracksUpdated = try c.decodeIfPresent(Int.self, forKey: .tracksUpdated) ?? 0
        tracksRemoved = try c.decodeIfPresent(Int.self, forKey: .tracksRemoved) ?? 0
        lastSyncAt = try c.decodeIfPresent(String.self, forKey: .lastSyncAt)
        error = try c.decodeIfPresent(String.self, forKey: .error)
    }
}

struct ApiErrorEnvelope: Codable, Sendable {
    let error: ApiErrorBody
}

struct ApiErrorBody: Codable, Sendable {
    let code: String
    let message: String
}

// MARK: - Local Persistence (compatible with existing Black Music desktop cache!)

struct PersistedSession: Codable, Sendable {
    var server_url: String
    var username: String
    var remember_cookie_name: String?
    var remember_cookie_value: String?
}

struct OfflineSnapshot: Codable, Sendable {
    var saved_at_unix: UInt64
    var username: String
    var tracks: [Track]
    var playlists: [Playlist]
    var history: [HistoryItem]
    var stats: LibraryStats
}

// MARK: - Navigation & Playback Types

enum RepeatMode: String, CaseIterable, Sendable {
    case off
    case all
    case one

    func next() -> RepeatMode {
        switch self {
        case .off: return .all
        case .all: return .one
        case .one: return .off
        }
    }
}

enum AppRoute: Hashable, Sendable {
    case home
    case recent
    case songs
    case artists
    case artistDetail(String)
    case albums
    case albumDetail(album: String, artist: String?, fromArtist: Bool)
    case favorites
    case downloads
    case downloadsArtistDetail(String)
    case downloadsAlbumDetail(String)
    case playlist(String)
    case settings
}

enum DownloadsTab: String, CaseIterable, Identifiable {
    case tracks = "Canciones"
    case artists = "Artistas"
    case albums = "Álbumes"
    var id: String { rawValue }
}

struct ArtistGroup: Identifiable, Hashable {
    let name: String
    let tracks: [Track]
    let albumCount: Int
    let coverTrack: Track
    var id: String { name }
}

struct AlbumGroup: Identifiable, Hashable {
    let name: String
    let artist: String
    let tracks: [Track]
    let coverTrack: Track
    var id: String { "\(name)__\(artist)" }
}

struct ToastMessage: Identifiable, Equatable {
    let id = UUID()
    let text: String
    let isError: Bool
    let isSuccess: Bool
}
