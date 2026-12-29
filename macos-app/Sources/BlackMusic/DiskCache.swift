import AppKit
import Foundation

final class DiskCache: @unchecked Sendable {
    let rootDir: URL
    let audioDir: URL
    let artworkDir: URL
    let sessionURL: URL
    let snapshotURL: URL

    private let imageMemCache: NSCache<NSString, NSImage> = {
        let c = NSCache<NSString, NSImage>()
        c.countLimit = 180
        c.totalCostLimit = 28 * 1024 * 1024 // ~28 MB bounded thumbnail cache
        return c
    }()

    private static let audioExtensions = ["mp3", "m4a", "flac", "ogg", "opus", "wav", "aac", "webm", "audio"]

    init() {
        let fm = FileManager.default
        let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? fm.temporaryDirectory
        // Shares the same directory format as Black Music desktop so existing
        // 30-day sessions, offline snapshots, and downloaded audio carry over seamlessly.
        let root = appSupport.appendingPathComponent("pe.saenz.Black-Music", isDirectory: true)
        self.rootDir = root
        self.audioDir = root.appendingPathComponent("cache/audio", isDirectory: true)
        self.artworkDir = root.appendingPathComponent("cache/artwork", isDirectory: true)
        self.sessionURL = root.appendingPathComponent("session.json")
        self.snapshotURL = root.appendingPathComponent("library_snapshot.json")

        try? fm.createDirectory(at: audioDir, withIntermediateDirectories: true)
        try? fm.createDirectory(at: artworkDir, withIntermediateDirectories: true)
        try? fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: root.path)
    }

    // MARK: - Session & Offline Snapshot

    func loadSession() -> PersistedSession? {
        guard let data = try? Data(contentsOf: sessionURL) else { return nil }
        return try? JSONDecoder().decode(PersistedSession.self, from: data)
    }

    func saveSession(_ session: PersistedSession) {
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        guard let data = try? enc.encode(session) else { return }
        atomicWritePrivate(data, to: sessionURL)
    }

    func clearSessionCookie() {
        guard var sess = loadSession() else { return }
        sess.remember_cookie_name = nil
        sess.remember_cookie_value = nil
        saveSession(sess)
    }

    func loadSnapshot() -> OfflineSnapshot? {
        guard let data = try? Data(contentsOf: snapshotURL) else { return nil }
        return try? JSONDecoder().decode(OfflineSnapshot.self, from: data)
    }

    func saveSnapshot(_ snapshot: OfflineSnapshot) {
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        atomicWritePrivate(data, to: snapshotURL)
    }

    func clearSnapshot() {
        try? FileManager.default.removeItem(at: snapshotURL)
    }

    // MARK: - Audio Disk Cache

    func audioPath(for trackId: String, mimeType: String, fileName: String) -> URL {
        let safe = Self.sanitizeId(trackId)
        let ext = Self.resolveAudioExtension(mimeType: mimeType, fileName: fileName)
        return audioDir.appendingPathComponent("\(safe).\(ext)")
    }

    func findCachedAudio(trackId: String) -> URL? {
        let fm = FileManager.default
        let safe = Self.sanitizeId(trackId)
        for ext in Self.audioExtensions {
            let candidate = audioDir.appendingPathComponent("\(safe).\(ext)")
            if fm.fileExists(atPath: candidate.path) {
                return candidate
            }
        }
        return nil
    }

    /// Validates cached audio file size against expected track byte size.
    /// Automatically purges truncated partial files so they re-download completely.
    func findValidCachedAudio(trackId: String, expectedSizeBytes: UInt64) -> URL? {
        guard let url = findCachedAudio(trackId: trackId) else { return nil }
        if expectedSizeBytes > 0 {
            if let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
               let len = attrs[.size] as? UInt64,
               len < expectedSizeBytes
            {
                try? FileManager.default.removeItem(at: url)
                return nil
            }
        }
        return url
    }

    @discardableResult
    func purgeTruncatedFiles(tracks: [Track]) -> Int {
        var removed = 0
        let fm = FileManager.default
        for t in tracks where t.sizeBytes > 0 {
            if let url = findCachedAudio(trackId: t.id),
               let attrs = try? fm.attributesOfItem(atPath: url.path),
               let len = attrs[.size] as? UInt64,
               len < t.sizeBytes
            {
                if (try? fm.removeItem(at: url)) != nil {
                    removed += 1
                }
            }
        }
        return removed
    }

    func listCachedTrackIds() -> Set<String> {
        var ids = Set<String>()
        guard let items = try? FileManager.default.contentsOfDirectory(
            at: audioDir,
            includingPropertiesForKeys: [.isRegularFileKey],
            options: [.skipsHiddenFiles]
        ) else {
            return ids
        }
        for url in items {
            if url.pathExtension.lowercased() == "part" || url.pathExtension.lowercased() == "tmp" {
                continue
            }
            let stem = url.deletingPathExtension().lastPathComponent
            if !stem.isEmpty {
                ids.insert(stem)
            }
        }
        return ids
    }

    func totalAudioCacheBytes() -> UInt64 {
        var total: UInt64 = 0
        guard let items = try? FileManager.default.contentsOfDirectory(
            at: audioDir,
            includingPropertiesForKeys: [.fileSizeKey],
            options: [.skipsHiddenFiles]
        ) else {
            return 0
        }
        for url in items {
            if let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize, size > 0 {
                total += UInt64(size)
            }
        }
        return total
    }

    func removeCachedAudio(trackId: String) -> Bool {
        guard let url = findCachedAudio(trackId: trackId) else { return false }
        return (try? FileManager.default.removeItem(at: url)) != nil
    }

    func clearAllMediaCache() {
        let fm = FileManager.default
        for dir in [audioDir, artworkDir] {
            if let items = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) {
                for url in items {
                    try? fm.removeItem(at: url)
                }
            }
        }
        imageMemCache.removeAllObjects()
    }

    // MARK: - Artwork Disk & Memory Cache

    func artworkURL(for trackId: String) -> URL {
        artworkDir.appendingPathComponent("\(Self.sanitizeId(trackId)).img")
    }

    func cachedArtworkImage(for trackId: String) -> NSImage? {
        if let hit = imageMemCache.object(forKey: trackId as NSString) {
            return hit
        }
        let url = artworkURL(for: trackId)
        guard let data = try? Data(contentsOf: url),
              let img = Self.downsampledImage(from: data, maxDimension: 512)
        else { return nil }
        imageMemCache.setObject(img, forKey: trackId as NSString, cost: data.count)
        return img
    }

    func saveArtworkData(_ data: Data, for trackId: String) -> NSImage? {
        let url = artworkURL(for: trackId)
        atomicWritePrivate(data, to: url)
        guard let img = Self.downsampledImage(from: data, maxDimension: 512) else { return nil }
        imageMemCache.setObject(img, forKey: trackId as NSString, cost: data.count)
        return img
    }

    static func downsampledImage(from data: Data, maxDimension: CGFloat) -> NSImage? {
        let options: [CFString: Any] = [
            kCGImageSourceShouldCache: false
        ]
        guard let source = CGImageSourceCreateWithData(data as CFData, options as CFDictionary) else {
            return NSImage(data: data)
        }
        let thumbOptions: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxDimension
        ]
        guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOptions as CFDictionary) else {
            return NSImage(data: data)
        }
        return NSImage(cgImage: cgImage, size: NSSize(width: cgImage.width, height: cgImage.height))
    }

    // MARK: - Helpers

    func atomicWritePrivate(_ data: Data, to target: URL) {
        let tmp = target.appendingPathExtension("tmp")
        do {
            try data.write(to: tmp, options: .atomic)
            try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: tmp.path)
            _ = try? FileManager.default.replaceItemAt(target, withItemAt: tmp)
            if FileManager.default.fileExists(atPath: tmp.path) {
                try? FileManager.default.removeItem(at: target)
                try FileManager.default.moveItem(at: tmp, to: target)
            }
        } catch {
            try? FileManager.default.removeItem(at: tmp)
        }
    }

    static func sanitizeId(_ id: String) -> String {
        String(id.filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") }.prefix(128))
    }

    static func resolveAudioExtension(mimeType: String, fileName: String) -> String {
        let m = mimeType.lowercased()
        if m.contains("mpeg") || m.contains("mp3") { return "mp3" }
        if m.contains("flac") { return "flac" }
        if m.contains("mp4") || m.contains("m4a") { return "m4a" }
        if m.contains("aac") { return "aac" }
        if m.contains("ogg") { return "ogg" }
        if m.contains("opus") { return "opus" }
        if m.contains("wav") { return "wav" }

        let ext = (fileName as NSString).pathExtension.lowercased()
        if ["mp3", "flac", "m4a", "aac", "ogg", "opus", "wav"].contains(ext) {
            return ext
        }
        return "mp3"
    }
}
