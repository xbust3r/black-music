import AppKit
import AVFoundation
import Foundation
import MediaPlayer

@MainActor
final class AudioPlayerEngine: NSObject, ObservableObject, AVAudioPlayerDelegate {
    @Published private(set) var isPlaying: Bool = false
    @Published private(set) var currentTime: Double = 0
    @Published private(set) var duration: Double = 0
    @Published private(set) var lastError: String?

    var volume: Float = 0.85 {
        didSet {
            player?.volume = isMuted ? 0 : volume
        }
    }

    var isMuted: Bool = false {
        didSet {
            player?.volume = isMuted ? 0 : volume
        }
    }

    var onTrackFinished: (() -> Void)?
    var onRemotePlayPause: (() -> Void)?
    var onRemoteNext: (() -> Void)?
    var onRemotePrevious: (() -> Void)?

    private var player: AVAudioPlayer?
    private var progressTimer: Timer?
    private var currentTrackMeta: Track?
    private var currentArtworkImage: NSImage?

    override init() {
        super.init()
        setupRemoteCommandCenter()
    }

    func play(fileURL: URL, track: Track, artwork: NSImage?) {
        stopProgressTimer()
        lastError = nil
        currentTrackMeta = track
        currentArtworkImage = artwork

        do {
            let newPlayer = try AVAudioPlayer(contentsOf: fileURL)
            newPlayer.delegate = self
            newPlayer.volume = isMuted ? 0 : volume
            newPlayer.prepareToPlay()
            let started = newPlayer.play()

            self.player = newPlayer
            self.duration = newPlayer.duration > 0
                ? newPlayer.duration
                : Double(track.durationMs ?? 0) / 1000.0
            self.currentTime = 0
            self.isPlaying = started

            if started {
                startProgressTimer()
            }
            updateNowPlayingInfo()
        } catch {
            self.player = nil
            self.isPlaying = false
            self.currentTime = 0
            self.duration = Double(track.durationMs ?? 0) / 1000.0
            self.lastError = "No se pudo reproducir el formato de audio: \(error.localizedDescription)"
            updateNowPlayingInfo()
        }
    }

    func updateArtwork(_ image: NSImage?) {
        currentArtworkImage = image
        updateNowPlayingInfo()
    }

    func togglePlayPause() {
        guard let player else { return }
        if player.isPlaying {
            player.pause()
            isPlaying = false
            stopProgressTimer()
        } else {
            if player.play() {
                isPlaying = true
                startProgressTimer()
            }
        }
        updateNowPlayingInfo()
    }

    func pause() {
        guard let player, player.isPlaying else { return }
        player.pause()
        isPlaying = false
        stopProgressTimer()
        updateNowPlayingInfo()
    }

    func resume() {
        guard let player, !player.isPlaying else { return }
        if player.play() {
            isPlaying = true
            startProgressTimer()
            updateNowPlayingInfo()
        }
    }

    func seek(to seconds: Double) {
        guard let player else { return }
        let clamped = max(0, min(seconds, player.duration))
        player.currentTime = clamped
        currentTime = clamped
        updateNowPlayingInfo()
    }

    func stop() {
        stopProgressTimer()
        player?.stop()
        player = nil
        isPlaying = false
        currentTime = 0
        duration = 0
        currentTrackMeta = nil
        currentArtworkImage = nil
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        MPNowPlayingInfoCenter.default().playbackState = .stopped
    }

    // MARK: - AVAudioPlayerDelegate

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor [weak self] in
            guard let self, self.player === player else { return }
            self.stopProgressTimer()
            self.isPlaying = false
            self.currentTime = self.duration
            self.updateNowPlayingInfo()
            if flag {
                self.onTrackFinished?()
            }
        }
    }

    // MARK: - Progress Timer (0% CPU when paused/idle)

    private func startProgressTimer() {
        stopProgressTimer()
        let t = Timer(timeInterval: 0.25, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, let player = self.player, player.isPlaying else { return }
                self.currentTime = player.currentTime
                if player.duration > 0 {
                    self.duration = player.duration
                }
            }
        }
        RunLoop.main.add(t, forMode: .common)
        progressTimer = t
    }

    private func stopProgressTimer() {
        progressTimer?.invalidate()
        progressTimer = nil
    }

    // MARK: - macOS Control Center / Media Keys / AirPods Integration

    private func setupRemoteCommandCenter() {
        let center = MPRemoteCommandCenter.shared()

        center.playCommand.isEnabled = true
        center.playCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in self?.resume() }
            return .success
        }

        center.pauseCommand.isEnabled = true
        center.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in self?.pause() }
            return .success
        }

        center.togglePlayPauseCommand.isEnabled = true
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in
                if let cb = self?.onRemotePlayPause {
                    cb()
                } else {
                    self?.togglePlayPause()
                }
            }
            return .success
        }

        center.nextTrackCommand.isEnabled = true
        center.nextTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in self?.onRemoteNext?() }
            return .success
        }

        center.previousTrackCommand.isEnabled = true
        center.previousTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in self?.onRemotePrevious?() }
            return .success
        }

        center.changePlaybackPositionCommand.isEnabled = true
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let posEvent = event as? MPChangePlaybackPositionCommandEvent else {
                return .commandFailed
            }
            Task { @MainActor [weak self] in
                self?.seek(to: posEvent.positionTime)
            }
            return .success
        }
    }

    private func updateNowPlayingInfo() {
        let center = MPNowPlayingInfoCenter.default()
        guard let track = currentTrackMeta else {
            center.nowPlayingInfo = nil
            center.playbackState = .stopped
            return
        }

        var info: [String: Any] = [
            MPMediaItemPropertyTitle: track.title,
            MPMediaItemPropertyArtist: track.displayArtist,
            MPMediaItemPropertyAlbumTitle: track.displayAlbum,
            MPMediaItemPropertyPlaybackDuration: duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: currentTime,
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? 1.0 : 0.0
        ]

        if let img = currentArtworkImage {
            let size = img.size
            info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: size) { _ in img }
        }

        center.nowPlayingInfo = info
        center.playbackState = isPlaying ? .playing : .paused
    }
}
