import Foundation

struct TrackPosition: Equatable, Sendable {
    let discNumber: Int?
    let trackNumber: Int?
}

enum TrackOrdering {
    /// Accent- and case-insensitive normalization for fast Spanish/Latin search.
    static func normalizeSearch(_ input: String) -> String {
        input
            .folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "es"))
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func getPosition(for track: Track) -> TrackPosition {
        if track.trackNumber != nil || track.discNumber != nil {
            let parsed = extractPosition(fileName: track.name, folderPath: track.folderPath)
            return TrackPosition(
                discNumber: track.discNumber ?? parsed.discNumber,
                trackNumber: track.trackNumber ?? parsed.trackNumber
            )
        }
        return extractPosition(fileName: track.name, folderPath: track.folderPath)
    }

    static func compareAlbumTracks(_ a: Track, _ b: Track) -> Bool {
        let pa = getPosition(for: a)
        let pb = getPosition(for: b)

        let da = pa.discNumber ?? 1
        let db = pb.discNumber ?? 1
        if da != db { return da < db }

        switch (pa.trackNumber, pb.trackNumber) {
        case let (ta?, tb?) where ta != tb:
            return ta < tb
        case (_?, nil):
            return true
        case (nil, _?):
            return false
        default:
            break
        }

        let na = normalizeSearch(a.title)
        let nb = normalizeSearch(b.title)
        if na != nb { return na < nb }
        return a.name.localizedStandardCompare(b.name) == .orderedAscending
    }

    static func extractPosition(fileName: String, folderPath: String) -> TrackPosition {
        let trimmed = fileName.trimmingCharacters(in: .whitespacesAndNewlines)
        let base: String
        if let dot = trimmed.lastIndex(of: "."), dot > trimmed.startIndex {
            base = String(trimmed[..<dot]).trimmingCharacters(in: .whitespacesAndNewlines)
        } else {
            base = trimmed
        }

        var disc = extractDisc(from: folderPath)
        guard !base.isEmpty else {
            return TrackPosition(discNumber: disc, trackNumber: nil)
        }

        // 1. "1-03 - Title" or "2.05 Title"
        if let (d, t) = matchDiscDashTrack(base) {
            return TrackPosition(discNumber: d, trackNumber: t)
        }

        // 2. "Pista 1" / "Track 02" / "#03" / "No. 4"
        if let t = matchLabeledPrefix(base) {
            return TrackPosition(discNumber: disc, trackNumber: t)
        }

        // 3. "(01) Title" / "[02] Title"
        if let t = matchBracketPrefix(base) {
            return TrackPosition(discNumber: disc, trackNumber: t)
        }

        // 4. "01 - Title" / "01. Title" / "01_Title" / "01 Title"
        if let t = matchNumericPrefix(base) {
            return TrackPosition(discNumber: disc, trackNumber: t)
        }

        // 5. "Artist - 02 - Title"
        if let t = matchMiddleDashNumber(base) {
            return TrackPosition(discNumber: disc, trackNumber: t)
        }

        // 6. Pure numeric "01"
        if base.count <= 3, let n = Int(base), n > 0 {
            return TrackPosition(discNumber: disc, trackNumber: n)
        }

        if disc == nil {
            disc = extractDisc(from: base)
        }
        return TrackPosition(discNumber: disc, trackNumber: nil)
    }

    private static func extractDisc(from text: String) -> Int? {
        let pattern = #"(?i)(?:^|[^a-z0-9])(?:disco|disc|cd)[\s._-]*(\d{1,2})(?:$|[^0-9])"#
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
              let range = Range(match.range(at: 1), in: text),
              let n = Int(text[range]), (1...20).contains(n)
        else { return nil }
        return n
    }

    private static func matchDiscDashTrack(_ base: String) -> (Int, Int)? {
        let pattern = #"^(\d{1,2})[-.](\d{1,3})(?:[\s._)-]|$)"#
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let m = regex.firstMatch(in: base, range: NSRange(base.startIndex..., in: base)),
              let r1 = Range(m.range(at: 1), in: base),
              let r2 = Range(m.range(at: 2), in: base),
              let d = Int(base[r1]), (1...20).contains(d),
              let t = Int(base[r2]), (1...999).contains(t)
        else { return nil }
        return (d, t)
    }

    private static func matchLabeledPrefix(_ base: String) -> Int? {
        let pattern = #"(?i)^(?:track|pista|no\.?|#)[\s.:_-]*(\d{1,3})\b"#
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let m = regex.firstMatch(in: base, range: NSRange(base.startIndex..., in: base)),
              let r = Range(m.range(at: 1), in: base),
              let n = Int(base[r]), n > 0
        else { return nil }
        return n
    }

    private static func matchBracketPrefix(_ base: String) -> Int? {
        let pattern = #"^[\(\[]\s*(\d{1,3})\s*[\)\]]"#
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let m = regex.firstMatch(in: base, range: NSRange(base.startIndex..., in: base)),
              let r = Range(m.range(at: 1), in: base),
              let n = Int(base[r]), n > 0
        else { return nil }
        return n
    }

    private static func matchNumericPrefix(_ base: String) -> Int? {
        let pattern = #"^(\d{1,3})(?:\s*[-.)_]\s*|\s+)"#
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let m = regex.firstMatch(in: base, range: NSRange(base.startIndex..., in: base)),
              let r = Range(m.range(at: 1), in: base),
              let n = Int(base[r]), n > 0, !(1900...2099).contains(n)
        else { return nil }
        return n
    }

    private static func matchMiddleDashNumber(_ base: String) -> Int? {
        let pattern = #"\s-\s(\d{1,3})\s-\s"#
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let m = regex.firstMatch(in: base, range: NSRange(base.startIndex..., in: base)),
              let r = Range(m.range(at: 1), in: base),
              let n = Int(base[r]), n > 0
        else { return nil }
        return n
    }
}

enum Formatters {
    static func duration(seconds: Double) -> String {
        guard seconds.isFinite, seconds >= 0 else { return "--:--" }
        let total = Int(seconds.rounded(.down))
        let h = total / 3600
        let m = (total % 3600) / 60
        let s = total % 60
        if h > 0 {
            return String(format: "%d:%02d:%02d", h, m, s)
        }
        return String(format: "%d:%02d", m, s)
    }

    static func duration(ms: UInt64?) -> String {
        guard let ms, ms > 0 else { return "--:--" }
        return duration(seconds: Double(ms) / 1000.0)
    }

    static func bytes(_ count: UInt64) -> String {
        let kb: Double = 1024
        let mb = kb * 1024
        let gb = mb * 1024
        let v = Double(count)
        if v >= gb { return String(format: "%.2f GB", v / gb) }
        if v >= mb { return String(format: "%.1f MB", v / mb) }
        if v >= kb { return String(format: "%.0f KB", v / kb) }
        return "\(count) B"
    }
}
