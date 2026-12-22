# Black Music — System Architecture Specification

> **Status**: Approved CTO Architecture Spec (Reconciled with CSO Security Baseline)  
> **Owner**: NEO (CTO)  
> **Runtime**: Node.js v26.15.0 (ESM, native `node:sqlite`, native `fetch`, `node:crypto`)  
> **Deployment Model**: 100% local, single-user, private — binds strictly to `127.0.0.1` with zero external database server.

---

## 1. System Overview & Core Principles

**Black Music** is a private, Spotify-inspired web music player that streams audio files directly from a user's Google Drive through a local Node.js proxy.

- **Zero External Infrastructure**: Metadata, playlists, play history, and encrypted OAuth credentials live in a local SQLite database (`data/black-music.db`) powered by Node's built-in `node:sqlite` (`DatabaseSync`).
- **Privacy First**: Server listens exclusively on `127.0.0.1`. Google OAuth tokens never leave the local backend and are never exposed to browser storage, cookies, or client-side JavaScript.
- **Least-Privilege Drive Access**: Requests ONLY `https://www.googleapis.com/auth/drive.readonly`. Connected user display info (`email`, `name`) is retrieved from Drive's own `GET /drive/v3/about?fields=user(displayName,emailAddress)` endpoint so zero extra OAuth scopes are required.
- **Direct Range-Aware Streaming**: Audio bytes are never downloaded to disk; `GET /api/stream/:id` transparently proxies HTTP `Range` requests (`206 Partial Content`) to Google Drive v3 with immediate abort cleanup on seek/skip.
- **Single-Command Lifecycle**: `npm run dev` launches both backend (`127.0.0.1:3001`) and Vite frontend (`127.0.0.1:5173`) together; `npm run build && npm start` runs a single production Express server serving both `/api` and the compiled SPA.

---

## 2. Tech Stack

### 2.1 Backend (`server/`)
- **Runtime**: Node.js v26.15.0 (ESM `"type": "module"`)
- **Framework**: `express@^4.21.2`
- **Language**: TypeScript `^5.8.2` + `tsx@^4.19.3` (dev watch)
- **Database**: `node:sqlite` (`DatabaseSync`) — zero native compilation
- **Google Drive & OAuth2**: Direct native `fetch` against Google OAuth2 & Drive API v3 REST endpoints with `AbortController`
- **Encryption**: `node:crypto` (AES-256-GCM with fresh 12-byte IV, AAD bound to setting purpose, envelope `v1:<iv_b64>:<tag_b64>:<ct_b64>`)
- **Env**: `dotenv@^16.4.7`
- **Tests**: Node.js built-in test runner (`node --test` via `tsx --test`)

### 2.2 Frontend (`client/`)
- **Framework**: React `^19.0.0` + React DOM `^19.0.0`
- **Build Tool**: Vite `^6.2.0` + `@vitejs/plugin-react@^4.3.4` (bound to `127.0.0.1:5173`, proxying `/api` to `http://127.0.0.1:3001`)
- **Language**: TypeScript `^5.8.2`
- **Routing**: `react-router-dom@^7.3.0`
- **Styling**: Tailwind CSS `^3.4.17` + `postcss` + `autoprefixer` (100% local, zero external CDN/fonts)
- **Icons**: `lucide-react@^0.479.0`
- **Audio Engine**: Native HTML5 `<audio>` + client-side Web Audio API synthesized Demo Mode for instant testing before connecting Google Drive

### 2.3 Root Orchestration
- Independent `server/package.json` and `client/package.json` orchestrated from root `package.json` (`concurrently`):
  - `npm run install:all` → installs root, `server`, and `client`
  - `npm run dev` → runs backend (`127.0.0.1:3001`) and frontend (`127.0.0.1:5173`) concurrently
  - `npm run build` → compiles `client` (`client/dist`) and `server` (`server/dist`)
  - `npm start` → runs `NODE_ENV=production node server/dist/index.js`
  - `npm run typecheck` → runs `tsc --noEmit` in both `server` and `client`
  - `npm test` → runs backend test suite

---

## 3. Exact Directory Layout

```text
black-music/
├── .env.example
├── .gitignore
├── package.json
├── README.md
├── data/                           # [GITIGNORED] chmod 0700
│   ├── .master.key                 # chmod 0600 (32-byte hex key)
│   └── black-music.db              # chmod 0600 (SQLite DB)
├── docs/
│   ├── ARCHITECTURE.md
│   └── SECURITY.md
├── server/
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts
│       ├── app.ts
│       ├── config.ts
│       ├── types.ts
│       ├── db/
│       │   ├── database.ts
│       │   └── schema.ts
│       ├── middleware/
│       │   ├── error.ts
│       │   └── security.ts
│       ├── services/
│       │   ├── crypto.ts
│       │   ├── settings.ts
│       │   ├── oauth.ts
│       │   ├── drive.ts
│       │   ├── sync.ts
│       │   ├── library.ts
│       │   └── playlists.ts
│       ├── routes/
│       │   ├── health.ts
│       │   ├── auth.ts
│       │   ├── drive.ts
│       │   ├── tracks.ts
│       │   ├── stream.ts
│       │   ├── playlists.ts
│       │   └── history.ts
│       └── __tests__/
│           ├── crypto.test.ts
│           └── api.test.ts
└── client/
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── tailwind.config.ts
    ├── postcss.config.js
    ├── index.html
    └── src/
        ├── main.tsx
        ├── App.tsx
        ├── index.css
        ├── types/api.ts
        ├── api/client.ts
        ├── utils/format.ts
        ├── utils/demoTracks.ts
        ├── context/PlayerContext.tsx
        ├── context/LibraryContext.tsx
        ├── hooks/useKeyboardShortcuts.ts
        ├── components/Layout/*
        ├── components/Player/*
        ├── components/Library/*
        ├── components/Playlists/*
        ├── components/Setup/*
        └── pages/*
```

---

## 4. SQLite Schema (`node:sqlite` `DatabaseSync`)

Pragmas on open: `journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout = 5000`, `synchronous = NORMAL`.

Tables:
- `settings(key TEXT PRIMARY KEY, value TEXT NOT NULL, is_encrypted INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)`
- `tracks(id TEXT PRIMARY KEY, name TEXT NOT NULL, title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL, mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL DEFAULT 0, duration_ms INTEGER, folder_id TEXT NOT NULL, folder_path TEXT NOT NULL DEFAULT '', thumbnail_url TEXT, md5_checksum TEXT, is_favorite INTEGER NOT NULL DEFAULT 0, play_count INTEGER NOT NULL DEFAULT 0, last_played_at TEXT, drive_modified_time TEXT, is_available INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`
- `playlists(id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', cover_color TEXT NOT NULL DEFAULT '#1DB954', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`
- `playlist_tracks(playlist_id TEXT NOT NULL, track_id TEXT NOT NULL, position INTEGER NOT NULL, added_at TEXT NOT NULL, PRIMARY KEY(playlist_id, track_id))`
- `play_history(id INTEGER PRIMARY KEY AUTOINCREMENT, track_id TEXT NOT NULL, played_at TEXT NOT NULL)`

---

## 5. Exact JSON Wire Contracts (camelCase)

```ts
export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
  };
}

export interface AuthStatus {
  configured: boolean;
  configSource: 'db' | 'env' | 'none';
  clientId: string | null;
  hasClientSecret: boolean;
  authenticated: boolean;
  redirectUri: string;
  user: {
    email: string;
    name: string;
  } | null;
  selectedFolder: {
    id: string;
    name: string;
  } | null;
}

export interface DriveFolder {
  id: string;
  name: string;
  parentId: string | null;
  modifiedTime: string | null;
}

export interface SyncStatus {
  status: 'idle' | 'syncing' | 'completed' | 'error';
  folderId: string | null;
  folderName: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  lastSyncAt: string | null;
  foldersScanned: number;
  filesFound: number;
  tracksAdded: number;
  tracksUpdated: number;
  tracksRemoved: number;
  error: string | null;
}

export interface Track {
  id: string;
  name: string;
  title: string;
  artist: string;
  album: string;
  mimeType: string;
  sizeBytes: number;
  durationMs: number | null;
  folderId: string;
  folderPath: string;
  isFavorite: boolean;
  playCount: number;
  lastPlayedAt: string | null;
  driveModifiedTime: string | null;
  streamUrl: string;
  createdAt: string;
  updatedAt: string;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  coverColor: string;
  trackCount: number;
  totalDurationMs: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlaylistTrackItem {
  position: number;
  addedAt: string;
  track: Track;
}

export interface PlaylistDetail extends Playlist {
  tracks: PlaylistTrackItem[];
}

export interface HistoryItem {
  historyId: number;
  playedAt: string;
  track: Track;
}

export interface LibraryStats {
  totalTracks: number;
  totalFavorites: number;
  totalPlaylists: number;
  totalArtists: number;
  totalAlbums: number;
  totalSizeBytes: number;
  totalDurationMs: number;
  lastSyncAt: string | null;
}
```

---

## 6. REST API Endpoints (Base `/api`)

- `GET /api/health`
- `GET /api/auth/status`
- `POST /api/auth/config` — `{ clientId, clientSecret }`
- `GET /api/auth/url` — returns `{ url }` (PKCE `S256` + single-use `state` with 10-min TTL, scope strictly `https://www.googleapis.com/auth/drive.readonly`)
- `GET /api/auth/callback` — validates `state`, exchanges `code` + `code_verifier`, fetches Drive user via `/drive/v3/about?fields=user(displayName,emailAddress)`, redirects `302` to `${CLIENT_ORIGIN}/settings?auth=success` (or `auth=error`)
- `POST /api/auth/logout` — `{ clearCredentials?: boolean }`, revokes token via POST form body, clears DB tokens
- `GET /api/drive/folders?parentId=root&q=&pageToken=`
- `POST /api/drive/folder` — `{ folderId, folderName }`
- `POST /api/drive/sync` — returns `202 SyncStatus`
- `GET /api/drive/sync/status` — returns `200 SyncStatus`
- `GET /api/tracks?q=&artist=&album=&favorite=&sort=&order=&limit=&offset=`
- `GET /api/tracks/:id`
- `POST /api/tracks/:id/favorite` — `{ isFavorite?: boolean }`
- `POST /api/tracks/:id/play` — `{ durationMs?: number }`
- `GET /api/library/stats`
- `GET /api/stream/:id` — strict local DB lookup + allowlisted audio MIME + strict `Range` regex + `AbortController` cleanup
- `GET /api/playlists`
- `GET /api/playlists/:id`
- `POST /api/playlists`
- `PATCH /api/playlists/:id`
- `DELETE /api/playlists/:id`
- `POST /api/playlists/:id/tracks` — `{ trackId }`
- `DELETE /api/playlists/:id/tracks/:trackId`
- `GET /api/history?limit=50&dedupe=true`

---

## 7. File Ownership Split

- **Ania (Main Developer)**: Root files (`package.json`, `.gitignore`, `.env.example`, `README.md`) and `server/**`
- **Ter (Developer)**: `client/**`
