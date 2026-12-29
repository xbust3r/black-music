#!/usr/bin/env bash
set -euo pipefail

# Packages the compiled pure-Rust Black Music binary into a native macOS
# "Black Music.app" bundle + "Black Music.dmg" installer (zero Chrome/WebView).

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
CRATE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$CRATE_DIR/.." && pwd)"

export PATH="$HOME/.cargo/bin:$PATH"

echo "[bundle-macos] Building optimized release binary..."
(cd "$CRATE_DIR" && cargo build --release)

BIN_PATH="$CRATE_DIR/target/release/black-music"
DIST_DIR="$CRATE_DIR/dist"
APP_DIR="$DIST_DIR/Black Music.app"
CONTENTS_DIR="$APP_DIR/Contents"
MACOS_DIR="$CONTENTS_DIR/MacOS"
RES_DIR="$CONTENTS_DIR/Resources"

rm -rf "$APP_DIR"
mkdir -p "$MACOS_DIR" "$RES_DIR"

cp "$BIN_PATH" "$MACOS_DIR/black-music"
chmod +x "$MACOS_DIR/black-music"

# Generate native macOS .icns icon from our 512x512 PWA icon if available
ICON_SRC="$REPO_ROOT/client/public/icon-512.png"
if [[ -f "$ICON_SRC" ]] && command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
  ICONSET_DIR="$DIST_DIR/AppIcon.iconset"
  rm -rf "$ICONSET_DIR"
  mkdir -p "$ICONSET_DIR"
  for sz in 16 32 128 256 512; do
    sips -z "$sz" "$sz" "$ICON_SRC" --out "$ICONSET_DIR/icon_${sz}x${sz}.png" >/dev/null
    sz2=$((sz * 2))
    if [[ "$sz2" -le 512 ]]; then
      sips -z "$sz2" "$sz2" "$ICON_SRC" --out "$ICONSET_DIR/icon_${sz}x${sz}@2x.png" >/dev/null
    fi
  done
  iconutil -c icns "$ICONSET_DIR" -o "$RES_DIR/AppIcon.icns"
  rm -rf "$ICONSET_DIR"
  echo "[bundle-macos] Generated AppIcon.icns"
fi

cat > "$CONTENTS_DIR/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleDevelopmentRegion</key>
    <string>es</string>
    <key>CFBundleDisplayName</key>
    <string>Black Music</string>
    <key>CFBundleExecutable</key>
    <string>black-music</string>
    <key>CFBundleIconFile</key>
    <string>AppIcon</string>
    <key>CFBundleIdentifier</key>
    <string>pe.saenz.black-music</string>
    <key>CFBundleInfoDictionaryVersion</key>
    <string>6.0</string>
    <key>CFBundleName</key>
    <string>Black Music</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>1.0.0</string>
    <key>CFBundleVersion</key>
    <string>1</string>
    <key>LSApplicationCategoryType</key>
    <string>public.app-category.music</string>
    <key>LSMinimumSystemVersion</key>
    <string>12.0</string>
    <key>NSHighResolutionCapable</key>
    <true/>
</dict>
</plist>
PLIST

# Ad-hoc sign so macOS Gatekeeper allows local launch cleanly
if command -v codesign >/dev/null 2>&1; then
  codesign --force --deep --sign - "$APP_DIR" >/dev/null 2>&1 || true
fi

BIN_SIZE="$(du -sh "$APP_DIR" | awk '{print $1}')"
echo "[bundle-macos] Created $APP_DIR ($BIN_SIZE)"

# Create compressed macOS .dmg installer with Applications symlink
DMG_STAGING="$DIST_DIR/dmg-staging"
DMG_PATH="$DIST_DIR/Black Music.dmg"
rm -rf "$DMG_STAGING" "$DMG_PATH"
mkdir -p "$DMG_STAGING"
cp -R "$APP_DIR" "$DMG_STAGING/"
ln -s /Applications "$DMG_STAGING/Applications"

if command -v hdiutil >/dev/null 2>&1; then
  hdiutil create -volname "Black Music" -srcfolder "$DMG_STAGING" -ov -format UDZO "$DMG_PATH" >/dev/null
  rm -rf "$DMG_STAGING"
  DMG_SIZE="$(du -sh "$DMG_PATH" | awk '{print $1}')"
  echo "[bundle-macos] Created $DMG_PATH ($DMG_SIZE)"
fi
