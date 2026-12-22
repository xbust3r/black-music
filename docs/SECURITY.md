# Black Music — Security & Privacy Baseline

**Owner:** Astra (CSO)  
**Target Stack:** Node.js v26.15.0 + Express + `node:sqlite` + React / Vite  
**Deployment Model:** Local-only, single-user private desktop web application (`127.0.0.1`)

---

## 1. Threat Model

Black Music runs locally on the user's machine and holds Google Drive OAuth2 credentials (`client_id`, `client_secret`, `access_token`, `refresh_token`) capable of reading files in the user's Google Drive. The primary threats and required mitigations are:

| ID | Threat | Attack Vector | Impact | Primary Mitigation |
|----|--------|---------------|--------|--------------------|
| **T1** | **Token & Secret Theft at Rest** | Other local users, malware, or cloud backups reading plaintext SQLite DB or `.env` files | Full read access to user's Google Drive | AES-256-GCM encryption of secrets/tokens in SQLite; random 32-byte key in `data/.master.key` (`0o600`); `data/` dir (`0o700`); `.gitignore` exclusions |
| **T2** | **OAuth2 CSRF / Login Fixation / Code Interception** | Attacker tricks browser into visiting `/api/auth/callback?code=...` with attacker's code or replays a callback | Account confusion, token swap, unauthorized auth flow | Cryptographically random server-side `state` nonce (10 min TTL, single-use) + PKCE (`S256`) + pinned loopback `redirect_uri` |
| **T3** | **SSRF & Arbitrary Drive File Exfiltration** | Caller passes arbitrary Drive file ID (e.g., private tax PDF/Doc) or crafted path/URL to `/api/stream/:id` | Exposure of non-audio private Drive files or internal network probing | Strict local `tracks` table lookup before proxying; explicit audio MIME allowlist; hardcoded Google Drive media URL; strict `Range` header regex |
| **T4** | **Google Drive Query (`q`) & SQL Injection** | Malicious folder ID or track search parameter injects clauses into Drive API `q` string or SQLite queries | Unauthorized Drive enumeration or local DB corruption | Strict regex validation (`'root'` or `^[a-zA-Z0-9_-]{10,128}$`); Drive `q` escaping; 100% parameterized `node:sqlite` queries |
| **T5** | **LAN Exposure & Cross-Site Localhost Access (CSRF / DNS Rebinding)** | Backend bound to `0.0.0.0` exposes music/auth to local Wi-Fi; malicious website sends requests to `127.0.0.1:3001` | Unauthorized Drive streaming, folder resync, or logout by LAN peers or visited websites | Bind strictly to `127.0.0.1`; `Host` header allowlist; strict CORS allowlist; JSON-only mutating endpoints (`POST`/`PUT`/`PATCH`/`DELETE`); `Cross-Origin-Resource-Policy` |
| **T6** | **XSS via Untrusted Drive Metadata** | Shared/downloaded audio files with malicious filenames or ID3 metadata (`<img onerror=...>`) rendered as HTML | Arbitrary JS execution in local origin, API abuse | Zero `dangerouslySetInnerHTML`/`innerHTML`; React JSX text escaping only; strict CSP; URL scheme validation |
| **T7** | **Secret Leakage in Git, Logs, or API Responses** | Committing `data/` or `.env`; logging Axios/Fetch error objects containing `Authorization` headers; returning `client_secret` in `/api/auth/status` | Permanent compromise of Google OAuth credentials | Strict `.gitignore`; API response redaction (booleans only); sanitized error/log formatter stripping tokens and secrets |
| **T8** | **Privacy & Telemetry Leakage** | Third-party CDNs, Google Fonts, analytics, or `Referer` headers leaking local activity | Loss of local-only privacy guarantee | Zero external network requests from frontend; `Referrer-Policy: no-referrer`; all assets bundled locally |

---

## 2. Mandatory Controls for Ania (Backend)

### 2.1 Network Binding & Host Validation
- **Loopback-only binding:** Backend MUST listen strictly on `127.0.0.1` by default:
  ```ts
  const HOST = process.env.HOST || '127.0.0.1';
  const PORT = Number(process.env.PORT) || 3001;
  app.listen(PORT, HOST, () => { /* ... */ });
  ```
- **DNS Rebinding protection:** Validate `req.headers.host` early in Express against allowed host values (`127.0.0.1:${PORT}`, `localhost:${PORT}`, and dev proxy hosts `127.0.0.1:5173`, `localhost:5173`). Return `403 Forbidden` for any other `Host` header.
- **Hide framework fingerprint:** Call `app.disable('x-powered-by')`.

### 2.2 Secret & Token Encryption at Rest (AES-256-GCM)
- **Master key management:**
  - Support optional env override `APP_ENCRYPTION_KEY` (must be exactly 64 hex chars = 32 bytes; fail fast on startup if provided and invalid).
  - If `APP_ENCRYPTION_KEY` is not set:
    1. Create `data/` directory with mode `0o700`.
    2. If `data/.master.key` does not exist, generate 32 random bytes (`crypto.randomBytes(32).toString('hex')`) and write with `{ flag: 'wx', mode: 0o600 }`.
    3. On every load of `data/.master.key`, enforce `0o600` (`fs.chmodSync(keyPath, 0o600)`) and verify the decoded key length is exactly 32 bytes.
  - Set SQLite DB file (`data/black-music.db`) permissions to `0o600` after creation.
- **Encryption algorithm & envelope format:**
  - Use `crypto.createCipheriv('aes-256-gcm', masterKey, iv)` with a **fresh 12-byte random IV** (`crypto.randomBytes(12)`) on every single encryption call. NEVER reuse an IV.
  - Bind AAD (Additional Authenticated Data) to the field purpose (e.g., `'oauth:client_secret'`, `'oauth:access_token'`, `'oauth:refresh_token'`) via `cipher.setAAD(Buffer.from(purpose, 'utf8'))`.
  - Store ciphertext as: `v1:<iv_base64>:<authTag_base64>:<ciphertext_base64>`.
  - On decrypt, verify prefix `v1:`, parse IV (12 bytes) and authTag (16 bytes), set matching AAD, and fail closed if authentication fails.
- **Fields that MUST be encrypted in SQLite:**
  - `client_secret`
  - `access_token`
  - `refresh_token`
- **Zero secret exposure in API responses & logs:**
  - NEVER return `client_secret`, `access_token`, `refresh_token`, or master key material in any HTTP response.
  - NEVER log raw request bodies, OAuth callback query strings (`code`), `Authorization` headers, or full upstream error objects. Use a redaction helper that strips/masks keys matching `/secret|token|authorization|password|code_verifier/i` before logging.

### 2.3 OAuth2 Hardening
- **Least-privilege scope:** Request ONLY `https://www.googleapis.com/auth/drive.readonly`.
- **Pinned `redirect_uri`:** Compute strictly from server config (`http://127.0.0.1:${PORT}/api/auth/callback` or `GOOGLE_REDIRECT_URI` env var). NEVER construct `redirect_uri` from `req.headers.origin`, `req.headers.referer`, or untrusted query params.
- **Server-side `state` nonce (CSRF protection):**
  - Generate `state = crypto.randomBytes(32).toString('base64url')`.
  - Store `{ state, codeVerifier, createdAt: Date.now() }` server-side with a **10-minute TTL** (`600_000 ms`).
  - On `GET /api/auth/callback`, validate `state` and `code`, delete `state` immediately (single-use), verify TTL, and reject unknown/expired state with `400 Bad Request`.
- **PKCE (`S256`):**
  - Generate `codeVerifier = crypto.randomBytes(32).toString('base64url')`.
  - Compute `codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url')`.
  - Send `code_challenge` & `code_challenge_method=S256` in auth URL, and `code_verifier` in token exchange.
- **Token lifecycle & revocation:**
  - Request `access_type=offline` and `prompt=consent` so a refresh token is issued.
  - When refreshing an expired `access_token`, re-encrypt and persist the updated token(s). If Google returns `invalid_grant`, clear stored tokens.
  - Disconnect/logout MUST be `POST /api/auth/logout` (never `GET`). Perform best-effort revocation via `POST https://oauth2.googleapis.com/revoke` (token in `application/x-www-form-urlencoded` body, NOT URL query string), then delete stored tokens from SQLite.

### 2.4 Stream Proxy Hardening (`GET /api/stream/:id`)
- **Strict ID lookup (NO arbitrary Drive proxying):**
  1. Validate `:id` format first. Reject invalid formats with `400 Bad Request`.
  2. ALWAYS query the local SQLite `tracks` table first. If not found, return `404 Not Found`.
  3. Re-validate `track.drive_id` matches `/^[a-zA-Z0-9_-]{10,128}$/`.
- **Strict audio MIME allowlist:**
  - Allowlist: `audio/mpeg`, `audio/mp3`, `audio/mp4`, `audio/x-m4a`, `audio/aac`, `audio/flac`, `audio/x-flac`, `audio/ogg`, `audio/opus`, `audio/wav`, `audio/x-wav`, `audio/webm`.
  - Reject anything else with `403 Forbidden`.
- **Hardcoded upstream URL (SSRF prevention):**
  - Strictly `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(track.drive_id)}?alt=media`.
- **Strict `Range` header validation:**
  - Must match `/^bytes=(\d+)-(\d*)$/`. Reject multi-range or malformed headers with `416 Range Not Satisfiable`.
  - Bounds-check against `track.size_bytes` when known (`416` with `Content-Range: bytes */${track.size_bytes}`).
  - Forward only reconstructed `bytes=${start}-${end ?? ''}` and `Authorization: Bearer <accessToken>`.
- **Safe response headers on stream:**
  - Force `Content-Type` to allowlisted `track.mime_type`, set `X-Content-Type-Options: nosniff`, `Accept-Ranges: bytes`, `Cache-Control: private, no-store`.
- **Client abort / disconnect handling:**
  - Use an `AbortController` on upstream `fetch()` and abort on `req.on('close')` / `res.on('close')` when `!res.writableEnded`.

### 2.5 Drive Query (`q`) & SQL Injection Prevention
- **Folder ID validation:** `'root'` or `/^[a-zA-Z0-9_-]{10,128}$/`. Reject anything else with `400 Bad Request`.
- **Defense-in-depth Drive `q` escaping:** Escape `\` and `'` before placing values inside single quotes.
- **Sync safety caps:** Cap recursive folder traversal depth (max `10`) and track `visitedFolderIds = new Set()` to prevent infinite loops.
- **SQLite parameterization:** 100% bound `?` parameters in `node:sqlite`.

### 2.6 HTTP Security Headers, CORS & Request Hardening
- **Strict CORS allowlist:** Exact origins `http://127.0.0.1:5173`, `http://localhost:5173`, `http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`. Reject disallowed `Origin` or `Sec-Fetch-Site: cross-site` with `403 Forbidden`.
- **Security response headers:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cross-Origin-Resource-Policy: same-site`, and strict CSP.
- **Body size & input validation:** `express.json({ limit: '100kb' })`, enforce max string lengths, and hide stack traces in global error handler.

### 2.7 Mandatory `.gitignore` Entries
Exclude `.env`, `.env.*` (except `!.env.example`), `*.key`, `.master.key`, `credentials.json`, `client_secret*.json`, `token.json`, `data/`, `*.db*`, `*.sqlite*`, `node_modules/`, `dist/`, `build/`, `*.log`, `.DS_Store`.

---

## 3. Mandatory Controls for Ter (Frontend)

### 3.1 Zero Client-Side Secret Persistence
- NEVER store `client_secret`, `access_token`, `refresh_token`, or OAuth `code` in `localStorage`, `sessionStorage`, IndexedDB, or cookies.
- Use `<input type="password" autoComplete="off" spellCheck={false} />` for `client_secret`, submit via JSON `POST`, and clear React state immediately on success.

### 3.2 XSS Prevention & Safe Metadata Rendering
- NEVER use `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `document.write`, `eval`, or `new Function`.
- Render all Drive filenames/metadata purely as JSX text nodes.
- Restrict dynamic `href`/`src` URLs to relative `/api/...`, `blob:`, or safe `data:image/...` URIs.

### 3.3 Zero Telemetry & Complete Local Privacy
- Zero external CDN links, Google Fonts, analytics, or external metadata lookups. Bundle everything locally; include `<meta name="referrer" content="no-referrer" />` in `index.html`.

### 3.4 Safe OAuth Redirect & Local Dev Proxy
- Bind Vite strictly to `127.0.0.1:5173` and proxy `/api` to `http://127.0.0.1:3001`.
- Verify OAuth URL starts with `https://accounts.google.com/o/oauth2/` before redirecting.
- Clean callback query params via `window.history.replaceState({}, '', '/')`.
- Trigger logout via `POST /api/auth/logout` with `Content-Type: application/json`.

---

## 4. Phase 4 Security Verification Checklist (Astra Audit)

- [ ] Loopback-only binding (`127.0.0.1`), `Host` header validation, `x-powered-by` disabled
- [ ] `data/` (`0o700`), `.master.key` & DB (`0o600`), AES-256-GCM with fresh 12-byte IV & AAD
- [ ] Zero plaintext secrets in DB, API responses, or logs
- [ ] OAuth2 `drive.readonly` scope, pinned `redirect_uri`, single-use `state` (10m TTL), PKCE `S256`, `POST` logout/revoke
- [ ] `/api/stream/:id` strict local DB lookup, audio MIME allowlist, strict `Range` regex, `AbortController` cleanup
- [ ] Folder ID regex validation, Drive `q` escaping, sync depth/cycle caps, parameterized SQLite
- [ ] Strict CORS & `Sec-Fetch-Site` check, security headers, 100kb JSON limit, safe error handler
- [ ] Frontend: zero secret storage, zero XSS sinks, zero external CDNs/fonts, `no-referrer` meta, safe OAuth URL check
- [ ] `.gitignore` completeness and zero committed secrets/data
