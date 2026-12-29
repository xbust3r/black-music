import Foundation

enum ApiError: LocalizedError {
    case invalidURL(String)
    case http(Int, String)
    case decoding(String)
    case network(String)
    case download(String)

    var errorDescription: String? {
        switch self {
        case .invalidURL(let msg): return msg
        case .http(_, let msg): return msg
        case .decoding(let msg): return "Respuesta JSON inválida: \(msg)"
        case .network(let msg): return msg
        case .download(let msg): return msg
        }
    }
}

actor ApiClient {
    let baseURL: String
    let origin: String
    private let parsedBaseURL: URL
    private let session: URLSession
    private let cookieStorage: HTTPCookieStorage
    private var csrfToken: String?
    private var rememberCookie: (name: String, value: String)?

    init(rawServerURL: String, persistedCookie: (name: String, value: String)? = nil) throws {
        let cleaned = rawServerURL.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let url = URL(string: cleaned),
              let scheme = url.scheme?.lowercased(),
              (scheme == "https" || scheme == "http"),
              let host = url.host, !host.isEmpty
        else {
            throw ApiError.invalidURL("La URL del servidor no es válida (ej. https://tu-dominio.com)")
        }

        let portSuffix = url.port.map { ":\($0)" } ?? ""
        self.baseURL = cleaned
        self.origin = "\(scheme)://\(host)\(portSuffix)"
        self.parsedBaseURL = url
        self.rememberCookie = persistedCookie

        let config = URLSessionConfiguration.ephemeral
        let storage = HTTPCookieStorage()
        storage.cookieAcceptPolicy = .always
        config.httpCookieStorage = storage
        config.httpShouldSetCookies = true
        config.timeoutIntervalForRequest = 45
        config.timeoutIntervalForResource = 180
        config.requestCachePolicy = .reloadIgnoringLocalCacheData

        if let persistedCookie, !persistedCookie.value.isEmpty {
            var props: [HTTPCookiePropertyKey: Any] = [
                .domain: host,
                .path: "/",
                .name: persistedCookie.name,
                .value: persistedCookie.value
            ]
            if scheme == "https" {
                props[.secure] = "TRUE"
            }
            if let cookie = HTTPCookie(properties: props) {
                storage.setCookie(cookie)
            }
        }

        self.cookieStorage = storage
        self.session = URLSession(configuration: config)
    }

    func buildPersistedSession(username: String) -> PersistedSession {
        PersistedSession(
            server_url: baseURL,
            username: username,
            remember_cookie_name: rememberCookie?.name,
            remember_cookie_value: rememberCookie?.value
        )
    }

    private func makeRequest(
        path: String,
        method: String = "GET",
        includeCSRF: Bool = false,
        jsonBody: Data? = nil,
        timeout: TimeInterval = 45,
        extraHeaders: [String: String] = [:]
    ) throws -> URLRequest {
        guard let url = URL(string: "\(baseURL)\(path)") else {
            throw ApiError.invalidURL("Ruta inválida: \(path)")
        }
        var req = URLRequest(url: url, timeoutInterval: timeout)
        req.httpMethod = method
        req.setValue("BlackMusicMac/1.0 (macOS; SwiftUI)", forHTTPHeaderField: "User-Agent")
        req.setValue(origin, forHTTPHeaderField: "Origin")
        if includeCSRF, let csrf = csrfToken, !csrf.isEmpty {
            req.setValue(csrf, forHTTPHeaderField: "X-CSRF-Token")
        }
        if let jsonBody {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = jsonBody
        }
        for (k, v) in extraHeaders {
            req.setValue(v, forHTTPHeaderField: k)
        }
        return req
    }

    private func captureRememberCookie(from response: HTTPURLResponse) {
        if let cookies = cookieStorage.cookies(for: parsedBaseURL) {
            for c in cookies where c.name == "__Host-bm_remember" || c.name == "bm_remember" {
                if c.value.isEmpty {
                    rememberCookie = nil
                } else {
                    rememberCookie = (c.name, c.value)
                }
            }
        }
        // Also parse Set-Cookie directly in case __Host- prefix is stripped or scoped strictly
        for (rawKey, rawVal) in response.allHeaderFields {
            guard String(describing: rawKey).lowercased() == "set-cookie" else { continue }
            let header = String(describing: rawVal)
            for part in header.components(separatedBy: ",") {
                let first = part.split(separator: ";").first?.trimmingCharacters(in: .whitespaces) ?? ""
                if let eq = first.firstIndex(of: "=") {
                    let name = String(first[..<eq]).trimmingCharacters(in: .whitespaces)
                    let value = String(first[first.index(after: eq)...]).trimmingCharacters(in: .whitespaces)
                    if name == "__Host-bm_remember" || name == "bm_remember" {
                        rememberCookie = value.isEmpty ? nil : (name, value)
                    }
                }
            }
        }
    }

    private func sendJSON<T: Decodable>(_ request: URLRequest, as type: T.Type) async throws -> T {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw ApiError.network("Sin conexión al servidor: \(error.localizedDescription)")
        }

        guard let http = response as? HTTPURLResponse else {
            throw ApiError.network("Respuesta inválida del servidor.")
        }
        captureRememberCookie(from: http)

        guard (200...299).contains(http.statusCode) else {
            if let envelope = try? JSONDecoder().decode(ApiErrorEnvelope.self, from: data) {
                throw ApiError.http(http.statusCode, "\(envelope.error.message) (\(envelope.error.code))")
            }
            throw ApiError.http(http.statusCode, "Error HTTP \(http.statusCode)")
        }

        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw ApiError.decoding(error.localizedDescription)
        }
    }

    // MARK: - Auth Endpoints

    func ownerStatus() async throws -> OwnerStatus {
        let req = try makeRequest(path: "/api/owner/status")
        let status = try await sendJSON(req, as: OwnerStatus.self)
        if let csrf = status.csrfToken {
            self.csrfToken = csrf
        }
        return status
    }

    func login(username: String, password: String, rememberMe: Bool) async throws -> OwnerStatus {
        let payload: [String: Any] = [
            "username": username,
            "password": password,
            "rememberMe": rememberMe
        ]
        let body = try JSONSerialization.data(withJSONObject: payload)
        let req = try makeRequest(path: "/api/owner/login", method: "POST", jsonBody: body)
        let status = try await sendJSON(req, as: OwnerStatus.self)
        if let csrf = status.csrfToken {
            self.csrfToken = csrf
        }
        if !rememberMe {
            self.rememberCookie = nil
        }
        return status
    }

    func logout() async {
        if let req = try? makeRequest(
            path: "/api/owner/logout",
            method: "POST",
            includeCSRF: true,
            jsonBody: Data("{}".utf8)
        ) {
            _ = try? await session.data(for: req)
        }
        rememberCookie = nil
        csrfToken = nil
    }

    // MARK: - Library Endpoints

    func fetchAllTracks() async throws -> [Track] {
        var all: [Track] = []
        var offset = 0
        let limit = 1000

        while true {
            let req = try makeRequest(path: "/api/tracks?limit=\(limit)&offset=\(offset)&sort=title&order=asc")
            let page = try await sendJSON(req, as: TracksResponse.self)
            all.append(contentsOf: page.tracks)
            if page.tracks.count < limit || all.count >= page.total {
                break
            }
            offset += page.tracks.count
        }
        return all
    }

    func fetchPlaylists() async throws -> [Playlist] {
        let req = try makeRequest(path: "/api/playlists")
        return try await sendJSON(req, as: PlaylistsResponse.self).playlists
    }

    func fetchPlaylistDetail(id: String) async throws -> PlaylistDetail {
        let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let req = try makeRequest(path: "/api/playlists/\(encoded)")
        return try await sendJSON(req, as: PlaylistDetail.self)
    }

    func fetchHistory() async throws -> [HistoryItem] {
        let req = try makeRequest(path: "/api/history?limit=60")
        return try await sendJSON(req, as: HistoryResponse.self).history
    }

    func fetchStats() async throws -> LibraryStats {
        let req = try makeRequest(path: "/api/library/stats")
        return try await sendJSON(req, as: LibraryStats.self)
    }

    func toggleFavorite(trackId: String) async throws -> Track {
        let encoded = trackId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? trackId
        let req = try makeRequest(
            path: "/api/tracks/\(encoded)/favorite",
            method: "POST",
            includeCSRF: true,
            jsonBody: Data("{}".utf8)
        )
        return try await sendJSON(req, as: Track.self)
    }

    func recordPlay(trackId: String, durationMs: UInt64?) async {
        let encoded = trackId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? trackId
        var payload: [String: Any] = [:]
        if let durationMs, durationMs > 0 {
            payload["durationMs"] = durationMs
        }
        guard let body = try? JSONSerialization.data(withJSONObject: payload),
              let req = try? makeRequest(
                path: "/api/tracks/\(encoded)/play",
                method: "POST",
                includeCSRF: true,
                jsonBody: body
              )
        else { return }
        _ = try? await session.data(for: req)
    }

    func triggerSync() async throws -> SyncStatus {
        let req = try makeRequest(
            path: "/api/drive/sync",
            method: "POST",
            includeCSRF: true,
            jsonBody: Data("{}".utf8),
            timeout: 180
        )
        return try await sendJSON(req, as: SyncStatus.self)
    }

    // MARK: - Artwork & Full HTTP 206 Range-Loop Audio Downloader

    func fetchArtworkData(track: Track) async -> Data? {
        let encoded = track.id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? track.id
        let path: String
        if let art = track.artworkUrl, art.hasPrefix("/") {
            path = art
        } else {
            path = "/api/tracks/\(encoded)/artwork"
        }
        guard let req = try? makeRequest(path: path, timeout: 15),
              let (data, resp) = try? await session.data(for: req),
              let http = resp as? HTTPURLResponse,
              (200...299).contains(http.statusCode),
              !data.isEmpty
        else { return nil }
        return data
    }

    /// Downloads the complete audio file looping `Range: bytes=<offset>-` across
    /// the backend's 2 MiB HTTP 206 Partial Content chunks until byte-complete.
    func downloadTrackToCache(
        track: Track,
        cache: DiskCache,
        onProgress: @escaping @Sendable (Double) -> Void
    ) async throws -> URL {
        if let existing = cache.findValidCachedAudio(trackId: track.id, expectedSizeBytes: track.sizeBytes) {
            onProgress(1.0)
            return existing
        }

        let target = cache.audioPath(for: track.id, mimeType: track.mimeType, fileName: track.name)
        let part = target.appendingPathExtension("part")
        let fm = FileManager.default
        try? fm.removeItem(at: part)
        fm.createFile(atPath: part.path, contents: nil, attributes: [.posixPermissions: 0o600])

        guard let handle = try? FileHandle(forWritingTo: part) else {
            throw ApiError.download("No se pudo crear el archivo temporal en caché.")
        }

        let streamPath: String
        if track.streamUrl.hasPrefix("/") {
            streamPath = track.streamUrl
        } else {
            let enc = track.id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? track.id
            streamPath = "/api/stream/\(enc)"
        }

        var offset: UInt64 = 0
        var totalExpected: UInt64? = track.sizeBytes > 0 ? track.sizeBytes : nil
        let maxChunks = 256 // up to 512 MiB lossless audio

        do {
            for _ in 0..<maxChunks {
                try Task.checkCancellation()

                var data: Data?
                var httpResp: HTTPURLResponse?
                var lastErr: Error?

                for attempt in 1...3 {
                    do {
                        let req = try makeRequest(
                            path: streamPath,
                            timeout: 90,
                            extraHeaders: ["Range": "bytes=\(offset)-"]
                        )
                        let (d, r) = try await session.data(for: req)
                        if let h = r as? HTTPURLResponse {
                            data = d
                            httpResp = h
                            break
                        }
                    } catch {
                        lastErr = error
                        if attempt < 3 {
                            try? await Task.sleep(nanoseconds: UInt64(attempt) * 350_000_000)
                        }
                    }
                }

                guard let chunkData = data, let http = httpResp else {
                    throw ApiError.download("Error descargando audio: \(lastErr?.localizedDescription ?? "red")")
                }

                captureRememberCookie(from: http)

                if http.statusCode == 200 {
                    let expectedLen = http.expectedContentLength > 0
                        ? UInt64(http.expectedContentLength)
                        : totalExpected
                    try handle.write(contentsOf: chunkData)
                    let written = UInt64(chunkData.count)
                    if let exp = expectedLen, written < exp {
                        throw ApiError.download("Descarga incompleta (\(written) de \(exp) bytes).")
                    }
                    offset = written
                    totalExpected = written
                    onProgress(1.0)
                    break
                }

                if http.statusCode == 206 {
                    let crHeader = http.value(forHTTPHeaderField: "Content-Range") ?? ""
                    guard let (rangeStart, rangeEnd, rangeTotal) = Self.parseContentRange(crHeader) else {
                        throw ApiError.download("Respuesta 206 sin encabezado Content-Range válido.")
                    }
                    guard rangeStart == offset, rangeEnd >= rangeStart, rangeTotal > 0 else {
                        throw ApiError.download("Rango de bytes inconsistente recibido del servidor.")
                    }

                    totalExpected = rangeTotal
                    let expectedChunk = rangeEnd - rangeStart + 1
                    let received = UInt64(chunkData.count)
                    guard received == expectedChunk else {
                        throw ApiError.download("Bloque incompleto (\(received) de \(expectedChunk) bytes).")
                    }

                    try handle.write(contentsOf: chunkData)
                    offset = rangeEnd + 1
                    onProgress(min(1.0, Double(offset) / Double(rangeTotal)))

                    if offset >= rangeTotal {
                        break
                    }
                    continue
                }

                throw ApiError.download("No se pudo transmitir audio (HTTP \(http.statusCode)).")
            }

            if let exp = totalExpected, offset < exp || offset == 0 {
                throw ApiError.download("La descarga no se completó por completo.")
            }

            try handle.close()
            try? fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: part.path)
            if fm.fileExists(atPath: target.path) {
                try? fm.removeItem(at: target)
            }
            try fm.moveItem(at: part, to: target)
            onProgress(1.0)
            return target
        } catch {
            try? handle.close()
            try? fm.removeItem(at: part)
            throw error
        }
    }

    static func parseContentRange(_ header: String) -> (start: UInt64, end: UInt64, total: UInt64)? {
        let trimmed = header.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("bytes ") else { return nil }
        let rest = trimmed.dropFirst(6)
        let parts = rest.split(separator: "/")
        guard parts.count == 2,
              let total = UInt64(parts[1].trimmingCharacters(in: .whitespaces))
        else { return nil }
        let bounds = parts[0].split(separator: "-")
        guard bounds.count == 2,
              let start = UInt64(bounds[0].trimmingCharacters(in: .whitespaces)),
              let end = UInt64(bounds[1].trimmingCharacters(in: .whitespaces))
        else { return nil }
        return (start, end, total)
    }
}
