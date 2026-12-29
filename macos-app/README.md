# Black Music for macOS (Native SwiftUI + AppKit + CoreAudio)

100% native macOS desktop client for **Black Music**, inspired by Apple Music for macOS.

- **Zero Chrome / Zero Electron / Zero WebView:** Built purely with SwiftUI, AppKit, AVFoundation (CoreAudio), and MediaPlayer.
- **Native macOS Integration:** Translucent sidebar vibrancy, unified Apple Music top transport & LCD bar, SF Symbols, native context menus, Menu Bar shortcuts, MacBook media keys (`F7/F8/F9`), AirPods controls, and Control Center Now Playing (`MPNowPlayingInfoCenter`).
- **Full HTTP 206 Chunked Cache:** Streams and caches complete tracks across 2 MiB partial responses so repeated plays use **0 KB** of bandwidth and work completely offline.
- **30-Day Persistent Session:** Reuses the server's `rememberMe` cookie securely with `0600` local file permissions.

## Build & Package

```bash
cd macos-app
./scripts/bundle-macos.sh
```

Outputs:
- `macos-app/dist/Black Music.app`
- `macos-app/dist/Black Music.dmg`
