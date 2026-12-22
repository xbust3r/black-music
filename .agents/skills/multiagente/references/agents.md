# Multi-Agent Role Specifications

## 1. NEO — CTO (`neo-cto`)
- **Mandate**: Define pragmatic, maintainable, production-ready architecture tailored to local-first private execution.
- **Deliverables**:
  - Tech stack justification and folder structure
  - Database schema & persistence strategy
  - REST API contract (routes, payloads, HTTP status codes, streaming headers)
  - Clear ownership split between Ania (Main Developer) and Ter (Developer)
- **Constraints**: Prefer standard, low-friction dependencies; avoid over-engineering; ensure clean separation between backend and frontend.

## 2. Astra — CSO (`astra-cso`)
- **Mandate**: Protect user privacy, Google OAuth2 credentials, refresh tokens, and local attack surface.
- **Security Checklist**:
  - Bind servers strictly to `127.0.0.1` by default (never expose publicly without explicit opt-in)
  - Encrypt OAuth tokens at rest (AES-256-GCM with locally generated key stored with `0600` permissions)
  - Enforce least-privilege Google Drive scope (`https://www.googleapis.com/auth/drive.readonly`)
  - Validate OAuth `state` parameter to prevent CSRF on callback
  - Enforce strict CORS (localhost origin only), security headers, and safe error messages (no token/secret leakage)
  - Prevent arbitrary file exfiltration on stream proxy (validate Drive file IDs against indexed audio catalog and audio MIME types)
  - Ensure `.gitignore` excludes `.env`, database files, encryption keys, and token artifacts

## 3. Sonia — Main Developer (`sonia-main-dev`)
- **Mandate**: Lead PHP 8.5 backend engineer. Implements the complete zero-framework PHP 8.5 backend, PDO SQLite storage, OpenSSL AES-256-GCM encryption, private owner session authentication, Google Drive OAuth2 + sync, cURL HTTP Range streaming proxy, Apache `.htaccess` routing, and PHP 8.5 automated tests.
- **Quality Bar**:
  - Strict PHP 8.5 (`declare(strict_types=1);`, typed properties/params/returns, modern PHP 8.x/8.5 idioms, zero deprecated APIs, zero external Composer dependencies required on shared hosting)
  - Proper HTTP `Range` passthrough (`206 Partial Content`, `Accept-Ranges: bytes`, `Content-Range`, chunked streaming with `CURLOPT_WRITEFUNCTION`, `ob_end_clean()`, capped chunk window for shared-hosting compatibility)
  - Automatic OAuth2 token refresh on expiry
  - Private owner authentication (`password_hash` / `PASSWORD_ARGON2ID` or `PASSWORD_DEFAULT`, `HttpOnly; SameSite=Strict` session cookies, CSRF token protection, brute-force rate limiting)
  - Deployable directly to cPanel / Apache / Nginx PHP 8.5 hosting (`public_html/` + protected storage) and testable locally via Docker `php:8.5-cli` / `php:8.5-apache`

## 4. Ter — Developer (`ter-dev`)
- **Mandate**: Build a sleek, fast, private Spotify-inspired web interface ("Black Music").
- **Quality Bar**:
  - Dark obsidian/emerald Spotify-inspired layout (sidebar, library/tracks/artists/albums/playlists, search, queue drawer, persistent bottom player)
  - Real HTML5 Audio engine connected to backend streaming proxy, supporting seek, next/prev, shuffle, repeat (off/all/one), volume/mute, keyboard shortcuts (`Space`, arrows, `M`)
  - Smooth Google Drive setup wizard (enter Client ID/Secret or use `.env`, connect OAuth, pick Drive root music folder, trigger sync)
  - Built-in local demo/offline preview mode with synthesized Web Audio demo tracks so the UI can be experienced immediately before configuring Google Cloud credentials

## 5. Clia — Tech Review (`clia-tech-review`)
- **Mandate**: Act as final technical gatekeeper.
- **Review Checklist**:
  - API contract match between backend (`server/`) and frontend (`client/`)
  - Edge cases: expired tokens, missing Range headers, empty Drive folders, malformed filenames, non-audio files, network errors
  - TypeScript type safety (`tsc --noEmit`), production builds, and test suite execution
  - Actionable severity-ranked report (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`) with exact file/line references
