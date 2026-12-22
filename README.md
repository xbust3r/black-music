# Black Music

**Private Spotify-style music player that streams your audio library directly from Google Drive — now powered by a zero-dependency PHP 8.5 backend ready for standard shared hosting (cPanel / Apache / Nginx).**  
**Reproductor de música privado estilo Spotify que reproduce tu biblioteca de audio directamente desde Google Drive — ahora con backend PHP 8.5 sin dependencias listo para hosting compartido (cPanel / Apache / Nginx).**

---

## PHP 8.5 Shared Hosting Deployment (English)

### Highlights
- **Zero Server Dependencies**: Pure strict PHP 8.5 (`declare(strict_types=1);`) with embedded SQLite (`pdo_sqlite`), OpenSSL (`aes-256-gcm`), and cURL. No Composer, no `vendor/`, no SSH, and no Node.js required on the hosting server.
- **Private Single-Owner Lock**: Fail-closed `/api/*` authentication gate with first-run owner account setup, Argon2id password hashing, SQLite login brute-force rate limiting (5 attempts / 15 min), hardened `HttpOnly; SameSite=Lax` sessions (auto-`Secure` + `__Host-bm_session` over HTTPS), and mandatory `X-CSRF-Token`.
- **Shared-Hosting Safe Streaming & Sync**: Releases PHP session locks (`session_write_close()`) before any Google Drive I/O, caps upstream `Range` windows to **2 MiB** (`206 Partial Content`) to prevent worker timeouts, and verifies upstream `Content-Type`.
- **Encrypted At-Rest Secrets**: OAuth `client_secret`, `access_token`, and `refresh_token` are encrypted with **AES-256-GCM** (fresh 12-byte IV + 16-byte tag + field AAD) inside `storage/black-music.db` (`0600`) using `storage/.master.key` (`0600`).

### 1. Build the Ready-to-Upload `deploy-php/` Bundle
```bash
npm run install:all
npm run build:php
```
This builds the React SPA (`client/dist/`) and assembles a clean, upload-ready **`deploy-php/`** directory containing `index.php`, `.htaccess`, `.user.ini`, `index.html`, `assets/`, `src/`, and an empty protected `storage/` folder (never bundling `.master.key`, SQLite databases, sessions, logs, or tests).

### 2. Upload to PHP 8.5 Shared Hosting (cPanel / FTP)
1. Ensure your domain uses **PHP 8.5** (cPanel → *Select PHP Version* / *MultiPHP Manager*) with standard extensions enabled: `pdo_sqlite`, `curl`, `openssl`, `json`, `mbstring`.
2. Ensure **HTTPS (SSL/TLS)** is enabled on your domain (e.g. AutoSSL / Let's Encrypt).
3. Upload the contents of `deploy-php/` into your domain's `public_html/` (or subdomain document root).
4. **Recommended Hardening — Move `storage/` Above `public_html/`**:
   - Move `public_html/storage` to `/home/<your-cpanel-user>/black-music-storage` (`chmod 700`).
   - Set environment variable `BLACK_MUSIC_STORAGE_DIR=/home/<your-cpanel-user>/black-music-storage` in `.htaccess` (`SetEnv BLACK_MUSIC_STORAGE_DIR ...`) or cPanel environment settings.
   - Even if left inside `public_html/storage`, both root `.htaccess` and `storage/.htaccess` block all direct HTTP access.
5. Create `storage/.env` (from `.env.example`) with your pinned HTTPS URL:
   ```dotenv
   APP_ENV=production
   APP_URL=https://music.yourdomain.com
   ```
6. In **Google Cloud Console → Credentials → OAuth 2.0 Client ID (Web application)**, add the authorized redirect URI:
   ```text
   https://music.yourdomain.com/api/auth/callback
   ```
   Enable the **Google Drive API** and scope `https://www.googleapis.com/auth/drive.readonly`.
7. Visit `https://music.yourdomain.com`, create your **Owner account**, sign in, configure your Google Client ID/Secret in **Settings**, connect Google Drive, select your music folder, and click **Sync**.

### 3. Local PHP 8.5 with Docker (`make build && make up`)
Works out of the box on any machine (zero external reverse proxy required, Google Drive OAuth works locally on `http://127.0.0.1:8080/api/auth/callback`):
```bash
npm run install:all
make build   # Build React SPA, package php/public, and build PHP 8.5 Docker image
make up      # Start locally at http://127.0.0.1:8080
make down    # Stop the container
```

**Optional: Local HTTPS `.test` domain with Traefik (`https://black-music.test`)**
If you run a local Traefik reverse proxy on an external `services_network` with `127.0.0.1 black-music.test` in `/etc/hosts`:
```bash
make up-test # Uses docker-compose.yml + docker-compose.traefik.yml
```
*(Note: Google Cloud OAuth 2.0 Web Clients reject reserved `.test` TLDs per the Public Suffix List; use `make up` on `http://127.0.0.1:8080` or a public HTTPS domain for live Google Drive OAuth.)*

**Checks & Tests:**
```bash
make lint    # PHP 8.5 php -l + TypeScript typecheck
make test    # Typecheck + Node tests + PHP 8.5 test suite
```

---

## Despliegue en Hosting Compartido PHP 8.5 (Español)

### Características Principales
- **Cero Dependencias en el Servidor**: PHP 8.5 estricto (`declare(strict_types=1);`) con SQLite integrado (`pdo_sqlite`), OpenSSL (`aes-256-gcm`) y cURL. No requiere Composer, `vendor/`, SSH ni Node.js en el servidor de hosting.
- **Acceso Privado de Propietario Único**: Todas las rutas `/api/*` están bloqueadas por defecto (fail-closed) hasta crear e iniciar sesión con tu cuenta de propietario (Argon2id, limitador anti fuerza bruta en SQLite de 5 intentos / 15 min, cookies `HttpOnly; SameSite=Lax` con `__Host-` + `Secure` bajo HTTPS y protección `X-CSRF-Token`).
- **Streaming y Sincronización Seguros para Hosting Compartido**: Libera el bloqueo de sesión PHP (`session_write_close()`) antes de llamadas a Drive, limita cada ventana de streaming `Range` a **2 MiB** (`206 Partial Content`) para evitar timeouts y valida el `Content-Type` de origen.
- **Secretos Cifrados en Reposo**: `client_secret`, `access_token` y `refresh_token` se cifran con **AES-256-GCM** (IV único de 12 bytes + AAD por clave) en `storage/black-music.db` (`0600`) usando `storage/.master.key` (`0600`).

### 1. Generar el Paquete Listo para Subir (`deploy-php/`)
```bash
npm run install:all
npm run build:php
```
Esto compila el frontend React y genera la carpeta limpia **`deploy-php/`** lista para subir por FTP o el Administrador de Archivos de cPanel (sin copiar jamás llaves `.master.key`, bases de datos, sesiones, logs ni tests).

### 2. Subir a Hosting Compartido PHP 8.5 (cPanel / FTP)
1. Selecciona **PHP 8.5** en cPanel (*MultiPHP Manager* / *Select PHP Version*) con las extensiones estándar `pdo_sqlite`, `curl`, `openssl`, `json` y `mbstring`.
2. Activa **HTTPS (SSL/TLS)** en tu dominio (AutoSSL / Let's Encrypt).
3. Sube el contenido de `deploy-php/` a `public_html/` (o la carpeta raíz de tu subdominio).
4. **Recomendación de Seguridad — Mover `storage/` Fuera de `public_html/`**:
   - Mueve `public_html/storage` a `/home/<tu-usuario>/black-music-storage` (permisos `700`).
   - Define `SetEnv BLACK_MUSIC_STORAGE_DIR /home/<tu-usuario>/black-music-storage` en tu `.htaccess` o variables de entorno del hosting.
   - Si lo mantienes dentro de `public_html/storage`, los archivos `.htaccess` bloquean todo acceso HTTP directo.
5. Crea `storage/.env` (basado en `.env.example`) con tu URL HTTPS fija:
   ```dotenv
   APP_ENV=production
   APP_URL=https://musica.tudominio.com
   ```
6. En **Google Cloud Console → Credenciales → ID de cliente OAuth 2.0 (Aplicación web)**, añade la URI de redireccionamiento autorizada:
   ```text
   https://musica.tudominio.com/api/auth/callback
   ```
   Activa la **Google Drive API** y el permiso de solo lectura `https://www.googleapis.com/auth/drive.readonly`.
7. Abre `https://musica.tudominio.com`, crea tu cuenta de **Propietario**, guarda tu Client ID y Client Secret en **Configuración**, conecta Google Drive, elige tu carpeta de música y pulsa **Sincronizar**.

### 3. Levantar en Local con Docker PHP 8.5 (`make build && make up`)
Funciona directo en cualquier computadora (sin depender de Traefik ni redes externas, y con soporte completo de Google OAuth local en `http://127.0.0.1:8080/api/auth/callback`):
```bash
npm run install:all
make build   # Compila SPA, empaqueta php/public y construye imagen PHP 8.5
make up      # Levanta en http://127.0.0.1:8080
make down    # Detiene el contenedor
```

**Opcional: Dominio local HTTPS `.test` con Traefik (`https://black-music.test`)**
Si usas un Traefik local en la red externa `services_network` con `127.0.0.1 black-music.test` en `/etc/hosts`:
```bash
make up-test # Usa docker-compose.yml + docker-compose.traefik.yml
```
*(Nota: Google Cloud OAuth 2.0 rechaza dominios `.test` por la Public Suffix List; para probar Google Drive OAuth en local usa `make up` en `http://127.0.0.1:8080` o tu dominio HTTPS público.)*

**Validación y pruebas:**
```bash
make lint    # php -l (PHP 8.5) + TypeScript typecheck
make test    # Typecheck + tests Node + suite PHP 8.5
```

---

## Legacy Local-Only Node.js Mode (Optional)
The original local-only Node.js (`127.0.0.1`) backend remains available in `server/`:
```bash
npm run dev       # Node API (3001) + Vite dev server (5173)
npm run build     # Build client + Node server
npm start         # Serve via Node on http://127.0.0.1:3001
npm test          # Run Node server tests
```

---

## Architecture & Security Documentation
- PHP 8.5 Hosting Architecture: [docs/ARCHITECTURE_PHP.md](docs/ARCHITECTURE_PHP.md)
- PHP 8.5 Hosting Security Baseline: [docs/SECURITY_PHP.md](docs/SECURITY_PHP.md)
- Original Local Node Architecture & Security: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/SECURITY.md](docs/SECURITY.md)

---

## Team Credits (Multi-Agent Engineering Team)
- **NEO (CTO)** — System Architecture & API Contracts
- **Astra (CSO)** — Threat Modeling & Security Baseline
- **Sonia (Main Developer)** — PHP 8.5 Zero-Dependency Backend, Packaging & Docker
- **Ter (Developer)** — Frontend UI, Owner Lock Gate & Audio Engine
- **Clia (Tech Review)** — Code Quality & Integration Verification
