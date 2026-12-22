# Black Music — PHP 8.5 Hosting Security & Privacy Baseline

**Owner:** Astra (CSO)  
**Target Stack:** PHP 8.5 (PDO SQLite + OpenSSL + cURL + native sessions) + React / Vite SPA  
**Deployment Model:** Internet-facing, single-owner private web application on shared hosting (cPanel / Apache / Nginx + PHP-FPM)  
**Supersedes (for PHP deployment):** `docs/SECURITY.md` (local-only `127.0.0.1` Node.js baseline)

---

## 1. Updated Threat Model (Internet-Facing PHP Hosting)

Moving Black Music from `127.0.0.1` to public shared hosting removes the loopback network boundary and introduces multi-tenant filesystem risks, internet-wide automated scanning, credential attacks, and PHP runtime pitfalls.

| ID | Threat | Attack Vector | Impact | Primary Mitigation |
|----|--------|---------------|--------|--------------------|
| **T1** | **Public Unauthorized Access to Private Drive & OAuth Setup** | Internet user/bot hits `/api/tracks`, `/api/stream/:id`, `/api/auth/config`, or hijacks first-run setup | Full unauthorized playback of private Google Drive audio, metadata leakage, or attacker takeover of instance | Fail-closed Owner Authentication middleware on all `/api/*` routes; atomic single-owner DB constraint on `/api/owner/setup` |
| **T2** | **Direct HTTP Download of SQLite DB, Keys, or Config** | Shared hosting deploys app inside `public_html/`; attacker requests `/storage/black-music.db`, `/.master.key`, `/.env`, `/.git/config`, or `/src/*.php` | Theft of database, master encryption key, OAuth secrets, and source code | Support `BLACK_MUSIC_STORAGE_DIR` outside `public_html/`; deny-all `storage/.htaccess` & root `.htaccess`/Nginx rules; `0700`/`0600` file perms |
| **T3** | **Session Hijacking, Fixation & Multi-Tenant `/tmp` Snooping** | Stolen session cookie over HTTP, pre-set session ID, XSS cookie theft, or co-hosted OS user reading default `/tmp/sess_*` | Full owner account takeover | `HttpOnly`, auto-`Secure` (HTTPS), `SameSite=Lax`, `use_strict_mode=1`, `session_regenerate_id(true)` on login/setup, isolated `storage/sessions/` (`0700`) |
| **T4** | **Cross-Site Request Forgery (CSRF)** | Malicious website triggers state-changing requests (`POST`/`PATCH`/`DELETE`) to authenticated owner's browser | Unauthorized OAuth disconnect, playlist tampering, folder resync, or config overwrite | 32-byte per-session `X-CSRF-Token` verified via `hash_equals()` + `SameSite=Lax` + `Content-Type: application/json` + `Origin`/`Sec-Fetch-Site` check |
| **T5** | **Owner Login Brute Force & Username Enumeration** | Automated credential stuffing or timing attacks against `POST /api/owner/login` | Compromise of owner account and private Drive access | SQLite rate limiter (5 failures / 15 min per IP & account → `429` + `Retry-After`), `password_verify()` with constant-time dummy hash fallback, uniform errors |
| **T6** | **PHP Session File Locking DoS** | Long-lived `GET /api/stream/:id` or `POST /api/drive/sync` holds PHP's exclusive session `flock()` | All concurrent player/UI requests hang until PHP-FPM worker exhaustion | Mandatory `session_write_close()` immediately after auth/CSRF checks and before any cURL, Drive API, sync, or streaming I/O |
| **T7** | **OAuth2 CSRF, Code Interception & Host Header Poisoning** | Spoofed `Host` / `X-Forwarded-Host` alters `redirect_uri` or post-login redirect; replayed callback swaps Drive account | OAuth token theft, open redirect, or attacker Drive binding | Pinned `APP_URL` / `GOOGLE_REDIRECT_URI` (HTTPS in prod); PKCE `S256`; single-use SQLite `state` (10m TTL) bound to `owner_id`; relative callback redirect |
| **T8** | **cURL SSRF, Protocol Smuggling & Arbitrary Drive File Exposure** | Crafted `:id` proxies non-audio private Drive files (PDF/Docs); cURL follows redirects to `file://`, `http://169.254.169.254`, or leaks `Authorization` header | Private non-audio file exfiltration, cloud/host metadata SSRF, Bearer token leak | Strict local `tracks` lookup (`is_available = 1`), audio MIME allowlist, hardcoded Drive URL, `CURLOPT_PROTOCOLS_STR => 'https'`, `CURLOPT_UNRESTRICTED_AUTH => false`, upstream `Content-Type` verification |
| **T9** | **Error Disclosure, Path Traversal & Injection (SQL / Drive `q`)** | `display_errors=1` exposes paths/tokens; crafted URI traverses directories; unparameterized SQL or Drive `q` string | Credential/path leakage, local file read, DB manipulation, unauthorized Drive listing | `display_errors=0`, `expose_php=Off`, redacted error handler, explicit route table (no dynamic file includes), PDO `ATTR_EMULATE_PREPARES=false`, strict regex + Drive `q` escaping |
| **T10** | **XSS & Privacy / Telemetry Leakage** | Malicious Drive track metadata executes JS; third-party CDNs or `Referer` headers leak private usage | Session/CSRF exfiltration, loss of privacy | Zero `dangerouslySetInnerHTML`/`innerHTML`, strict CSP (`default-src 'self'`), zero external CDNs/fonts, `Referrer-Policy: no-referrer` |

---

## 2. Mandatory Controls for Sonia (PHP 8.5 Backend)

### 2.1 Fail-Closed Owner Authentication Gate

1. **Global Middleware (Default-Deny):**
   - Every request matching `/api/*` MUST pass through the Owner Authentication middleware BEFORE route dispatch.
   - **Exact Public Allowlist (NO other `/api/*` route may bypass auth):**
     1. `GET /api/health` — returns minimal `{ "status": "ok" }` ONLY (no PHP version, paths, DB stats, or owner state).
     2. `GET /api/owner/status` — returns `{ "setupRequired": bool, "authenticated": bool, "username": string|null, "csrfToken": string|null }`. When `authenticated === false`, `username` and `csrfToken` MUST be `null`.
     3. `POST /api/owner/setup` — allowed ONLY when zero owner accounts exist.
     4. `POST /api/owner/login` — rate-limited credential verification.
     5. `GET /api/auth/callback` — validates active owner session AND single-use DB OAuth `state` bound to `owner_id`.
   - Any unauthenticated request to any other `/api/*` route MUST immediately return HTTP `401` with:
     ```json
     { "error": { "code": "OWNER_AUTH_REQUIRED", "message": "Authentication required" } }
     ```

2. **Initial Owner Setup (`POST /api/owner/setup`):**
   - Enforce a single-owner schema constraint in SQLite (`id INTEGER PRIMARY KEY CHECK (id = 1)`).
   - Validate `username` (`/^[a-zA-Z0-9._-]{3,40}$/`) and `password` (`>= 10` chars, `<= 128` bytes; `<= 72` if bcrypt).
   - Hash with `password_hash($password, defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_DEFAULT)`.
   - Atomic insert (`INSERT OR IGNORE INTO owners (id, ...) VALUES (1, ...)`), returning `409 OWNER_ALREADY_CONFIGURED` if an owner already exists.
   - Regenerate session ID (`session_regenerate_id(true)`), rotate CSRF token, return `201 Created`.

3. **Owner Login (`POST /api/owner/login`) & Brute-Force Protection:**
   - SQLite rate limiter (`auth_rate_limits` table) tracking both `ip:<REMOTE_ADDR>` and `acct:<strtolower(username)>`: max **5 failed attempts / 15 minutes** → `429 TOO_MANY_REQUESTS` with `Retry-After` header.
   - Never trust `X-Forwarded-For` unless `TRUSTED_PROXY_IPS` explicitly includes `REMOTE_ADDR`.
   - Always run `password_verify()` (using a precomputed dummy hash when user doesn't exist) and return uniform `401 INVALID_CREDENTIALS`.
   - Call `session_regenerate_id(true)`, rotate `csrf_token`, and transparently rehash if `password_needs_rehash()`.

4. **Owner Logout (`POST /api/owner/logout`):**
   - Requires authenticated session + valid `X-CSRF-Token`. Clears session, expires cookie, calls `session_destroy()`.

### 2.2 Hardened PHP Sessions, OAuth Cookie Design & Lock Prevention
- **Session Cookie Design:** `SameSite=Lax`, `HttpOnly=true`, auto-`Secure` on HTTPS (`__Host-bm_session` over HTTPS, `bm_session` over HTTP local dev), `use_strict_mode=1`, `use_only_cookies=1`, `use_trans_sid=0`, isolated `$storageDir . '/sessions'` (`0700`).
- **Timeouts:** 24h idle (`last_activity`), 7d absolute (`login_at`).
- **CRITICAL — Release Session Lock:** Call `session_write_close()` immediately after auth/CSRF validation and BEFORE `GET /api/stream/:id`, `POST /api/drive/sync`, `GET /api/drive/folders`, `GET /api/auth/callback` token exchange, `POST /api/auth/logout`, and read-only `GET` endpoints.

### 2.3 CSRF Protection
- 32-byte random `csrfToken` (`bin2hex(random_bytes(32))`) in session, verified with `hash_equals()` via `X-CSRF-Token` header on ALL mutating `/api/*` routes except `POST /api/owner/setup` and `POST /api/owner/login`.
- On ALL mutating `/api/*` routes (including `setup`/`login`): require `Content-Type: application/json` (`415` otherwise), reject `Sec-Fetch-Site: cross-site` (`403`), and reject mismatched `Origin` (`403`).

### 2.4 Storage, Secrets & Shared Hosting File Protection
- Support `BLACK_MUSIC_STORAGE_DIR` outside `public_html/`; protect default `storage/` with deny-all `.htaccess` and `0700`/`0600` permissions.
- Root `.htaccess` blocks dotfiles, `src/`, `storage/`, `vendor/`, `docs/`, `tests/`, `*.db*`, `*.sqlite*`, `*.key`, `*.env`, `*.log`, and disables directory listings.
- AES-256-GCM via `openssl_encrypt('aes-256-gcm')`, fresh 12-byte `random_bytes(12)` IV, 16-byte tag, AAD `setting:<key>`, envelope `v1:<iv_b64>:<tag_b64>:<ct_b64>`.
- `ini_set('display_errors', '0')`, `header_remove('X-Powered-By')`, `.user.ini` with `expose_php = Off`, redacted error/log handler.

### 2.5 Pinned `APP_URL`, Host Validation & OAuth2 Hardening
- Never build `redirect_uri` from untrusted `Host`/`X-Forwarded-Host`. Use `APP_URL` / `GOOGLE_REDIRECT_URI` (HTTPS required in production; loopback `http://127.0.0.1` / `http://localhost` allowed in `development`).
- Least-privilege scope `https://www.googleapis.com/auth/drive.readonly`, PKCE `S256`, single-use SQLite `oauth_states` (10m TTL) bound to `owner_id`, relative post-callback redirect `/settings?auth=success` or `/settings?auth=error&reason=...`.

### 2.6 cURL Stream Proxy Hardening (`GET /api/stream/:id`)
- Call `session_write_close()` first.
- Validate `:id` regex, lookup local `tracks` (`is_available = 1`), allowlisted audio MIME, strict `Range` regex `/^bytes=(\d+)-(\d*)$/` + bounds check (`416`), hardcoded Drive URL (`https://www.googleapis.com/drive/v3/files/<id>?alt=media&supportsAllDrives=true`).
- Hardened cURL: `CURLOPT_SSL_VERIFYPEER => true`, `CURLOPT_SSL_VERIFYHOST => 2`, `CURLOPT_PROTOCOLS_STR => 'https'`, `CURLOPT_REDIR_PROTOCOLS_STR => 'https'`, `CURLOPT_UNRESTRICTED_AUTH => false`, `CURLOPT_MAXREDIRS => 3`.
- Verify upstream `Content-Type` is `audio/*` or `application/octet-stream` before flushing body bytes.
- Force safe response headers (`Content-Type: <allowlisted track.mime_type>`, `X-Content-Type-Options: nosniff`, `Accept-Ranges: bytes`, `Cache-Control: private, no-store`), check `connection_aborted()` inside `CURLOPT_WRITEFUNCTION`.

### 2.7 SQL Injection, Drive `q` Injection, Path Traversal & Input Limits
- PDO `ATTR_EMULATE_PREPARES => false`, 100% bound parameters, allowlisted `ORDER BY`.
- Strict folder ID regex + Drive `q` escaping + sync depth cap (`10`) & cycle guard.
- Explicit route table (no dynamic includes); 100 KB max JSON body cap.

### 2.8 Security Headers, CORS & `.gitignore`
- Global headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cross-Origin-Resource-Policy: same-origin`, conditional `Strict-Transport-Security` (HTTPS only), strict `Content-Security-Policy`, and `Cache-Control: no-store` on `/api/*`.
- No wildcard CORS; same-origin in production, explicit dev allowlist only when `APP_ENV=development`.

---

## 3. Mandatory Controls for Ter (Frontend)

- Keep `csrfToken` strictly in React memory (NEVER in `localStorage`/`sessionStorage`/cookies).
- Send `credentials: 'same-origin'` on all `fetch()` calls and `X-CSRF-Token` on all mutating calls (except `setup`/`login`).
- Password inputs use `type="password"` and clear React state immediately upon submit.
- Intercept `401 OWNER_AUTH_REQUIRED` centrally: clear in-memory `csrfToken`, owner session, library/playlists/history cache, pause/clear `<audio>`, and render Owner Lock/Login screen.
- Display `429 TOO_MANY_REQUESTS` lockout countdown/message cleanly.
- Zero XSS sinks, zero external CDNs/fonts, `no-referrer` meta, strict `https://accounts.google.com/o/oauth2/` URL check.

---

## 4. Phase 4 PHP Security Audit Checklist (Astra Audit)

- [ ] Fail-closed Owner Auth gate on all `/api/*` routes (exact 5-route allowlist)
- [ ] Single-owner atomic setup (`CHECK (id = 1)`), strong password hashing, login rate limiter (5/15m per IP & account), constant-time dummy hash verification, `session_regenerate_id(true)`
- [ ] Hardened sessions (`HttpOnly`, auto-`Secure` / `__Host-` on HTTPS, `SameSite=Lax`, isolated `storage/sessions` `0700`, idle/absolute expiry) + `session_write_close()` before streaming/sync/Drive calls
- [ ] `X-CSRF-Token` (`hash_equals`) + `Content-Type: application/json` + `Sec-Fetch-Site`/`Origin` checks on mutating routes
- [ ] Storage protection (`BLACK_MUSIC_STORAGE_DIR`, `storage/.htaccess`, root `.htaccess`, `.user.ini`, `0700`/`0600` perms)
- [ ] OpenSSL AES-256-GCM (`v1:<iv>:<tag>:<ct>`, 12-byte IV, 16-byte tag, AAD `setting:<key>`) + zero secret/error leakage
- [ ] Pinned `APP_URL`/`GOOGLE_REDIRECT_URI`, PKCE `S256`, SQLite single-use `oauth_states` bound to `owner_id`, `drive.readonly` only
- [ ] Hardened cURL streaming proxy (DB lookup, MIME allowlist, Range regex, HTTPS-only protocols, `UNRESTRICTED_AUTH=false`, upstream MIME verification, `connection_aborted()`)
- [ ] PDO `ATTR_EMULATE_PREPARES=false`, Drive `q` escaping, 100 KB JSON limit, security headers, `.gitignore`
- [ ] Frontend: memory-only CSRF token, `credentials: 'same-origin'`, `401` state wipe + audio stop, zero XSS/CDNs
