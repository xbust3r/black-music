import AppKit
import SwiftUI

enum BMTheme {
    // Saenz Electric Blue + Neon Green harmonised with native macOS dark chrome
    static let accentBlue = Color(red: 0.0, green: 0.40, blue: 1.0)         // #0066FF
    static let accentBlueBright = Color(red: 0.17, green: 0.51, blue: 1.0)  // #2B82FF
    static let accentBlueLight = Color(red: 0.58, green: 0.77, blue: 0.99)  // #93C5FD
    static let accentGreen = Color(red: 0.0, green: 0.92, blue: 0.45)       // #00EB73
    static let surfaceDeep = Color(red: 0.05, green: 0.06, blue: 0.09)      // Deep Apple Music Dark
    static let surfaceCard = Color(white: 1.0, opacity: 0.05)
    static let surfaceHover = Color(white: 1.0, opacity: 0.09)
    static let hairline = Color(white: 1.0, opacity: 0.09)

    static func seedColor(for seed: String) -> Color {
        var hash: UInt32 = 2166136261
        for b in seed.utf8 {
            hash ^= UInt32(b)
            hash = hash &* 16777619
        }
        let palette: [Color] = [
            Color(red: 0.09, green: 0.30, blue: 0.68),
            Color(red: 0.08, green: 0.46, blue: 0.38),
            Color(red: 0.17, green: 0.26, blue: 0.62),
            Color(red: 0.10, green: 0.40, blue: 0.54),
            Color(red: 0.32, green: 0.22, blue: 0.60),
            Color(red: 0.12, green: 0.38, blue: 0.48),
            Color(red: 0.09, green: 0.48, blue: 0.32),
            Color(red: 0.20, green: 0.30, blue: 0.56)
        ]
        return palette[Int(hash) % palette.count]
    }

    static func color(hex: String) -> Color {
        let clean = hex.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "#", with: "")
        guard clean.count == 6, let val = UInt64(clean, radix: 16) else { return accentBlue }
        return Color(
            red: Double((val >> 16) & 0xFF) / 255.0,
            green: Double((val >> 8) & 0xFF) / 255.0,
            blue: Double(val & 0xFF) / 255.0
        )
    }
}

/// Crisp Apple Music artwork cover with automatic lazy loading, soft drop shadow, and fallback disc emblem.
struct ArtworkView: View {
    @EnvironmentObject var store: AppStore
    let track: Track
    let size: CGFloat
    var cornerRadius: CGFloat = 8
    var circular: Bool = false
    var shadowRadius: CGFloat = 6

    var body: some View {
        let image = store.artworkImages[track.id]
        ZStack {
            if let nsImage = image {
                Image(nsImage: nsImage)
                    .resizable()
                    .aspectRatio(contentMode: .fill)
                    .frame(width: size, height: size)
            } else {
                let base = BMTheme.seedColor(for: "\(track.artist)-\(track.album)")
                LinearGradient(
                    colors: [base.opacity(0.95), base.opacity(0.55)],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
                .frame(width: size, height: size)
                .overlay(
                    Image(systemName: circular ? "music.mic" : "music.note")
                        .font(.system(size: max(12, size * 0.34), weight: .semibold))
                        .foregroundStyle(.white.opacity(0.75))
                )
            }
        }
        .frame(width: size, height: size)
        .clipShape(
            circular
                ? AnyShape(Circle())
                : AnyShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
        )
        .overlay(
            Group {
                if circular {
                    Circle().strokeBorder(.white.opacity(0.12), lineWidth: 0.75)
                } else {
                    RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                        .strokeBorder(.white.opacity(0.10), lineWidth: 0.75)
                }
            }
        )
        .shadow(color: .black.opacity(shadowRadius > 0 ? 0.35 : 0), radius: shadowRadius, y: shadowRadius * 0.45)
        .onAppear {
            store.ensureArtwork(for: track)
        }
    }
}

/// Crisp 3-bar Apple Music animated playing equalizer indicator.
struct EqualizerBarsView: View {
    let isPlaying: Bool
    var color: Color = BMTheme.accentBlueBright
    @State private var phase: Bool = false

    var body: some View {
        HStack(alignment: .bottom, spacing: 2) {
            bar(height: isPlaying ? (phase ? 12 : 5) : 4, duration: 0.42)
            bar(height: isPlaying ? (phase ? 6 : 13) : 8, duration: 0.34)
            bar(height: isPlaying ? (phase ? 11 : 4) : 5, duration: 0.48)
        }
        .frame(width: 14, height: 14, alignment: .bottom)
        .onAppear {
            if isPlaying {
                phase = true
            }
        }
        .onChange(of: isPlaying) { _, playing in
            phase = playing
        }
    }

    private func bar(height: CGFloat, duration: Double) -> some View {
        RoundedRectangle(cornerRadius: 1)
            .fill(color)
            .frame(width: 2.5, height: height)
            .animation(
                isPlaying
                    ? .easeInOut(duration: duration).repeatForever(autoreverses: true)
                    : .easeOut(duration: 0.2),
                value: phase
            )
    }
}

/// Apple Music style emblem mark for Login / Brand header.
struct SaenzEmblemView: View {
    let size: CGFloat

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.24, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [BMTheme.accentBlue, Color(red: 0.0, green: 0.25, blue: 0.85)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
            Image(systemName: "waveform")
                .font(.system(size: size * 0.48, weight: .bold))
                .foregroundStyle(.white)
        }
        .frame(width: size, height: size)
        .overlay(
            RoundedRectangle(cornerRadius: size * 0.24, style: .continuous)
                .strokeBorder(.white.opacity(0.22), lineWidth: 1)
        )
        .shadow(color: BMTheme.accentBlue.opacity(0.45), radius: 10, y: 4)
    }
}
