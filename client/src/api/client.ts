import type {
  ApiErrorResponse,
  AuthStatus,
  DriveFolder,
  DriveFoldersResponse,
  HistoryItem,
  LibraryStats,
  OwnerStatus,
  Playlist,
  PlaylistDetail,
  SecurityEvent,
  SyncStatus,
  Track,
  TracksQueryParams,
} from '../types/api';

// Kept strictly in module memory (never persisted to localStorage, sessionStorage, IndexedDB, or cookies)
let csrfToken: string | null = null;
let onOwnerAuthRequired: (() => void) | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = typeof token === 'string' && token.trim().length > 0 ? token : null;
}

export function clearCsrfToken(): void {
  csrfToken = null;
}

export function setOnOwnerAuthRequired(cb: (() => void) | null): void {
  onOwnerAuthRequired = cb;
}

export function triggerOwnerAuthRequired(): void {
  clearCsrfToken();
  onOwnerAuthRequired?.();
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly retryAfterSeconds?: number;

  constructor(status: number, code: string, message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function parseRetryAfterSeconds(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
  }
  const timestamp = Date.parse(trimmed);
  if (!Number.isNaN(timestamp)) {
    const diffSeconds = Math.ceil((timestamp - Date.now()) / 1000);
    return diffSeconds > 0 ? diffSeconds : undefined;
  }
  return undefined;
}

async function request<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    signal?: AbortSignal;
  } = {}
): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  let bodyStr: string | undefined;
  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    bodyStr = JSON.stringify(options.body ?? {});

    const pathname = path.split('?')[0];
    const isCsrfExemptRoute = pathname === '/api/owner/setup' || pathname === '/api/owner/login';
    if (csrfToken && !isCsrfExemptRoute) {
      headers['X-CSRF-Token'] = csrfToken;
    }
  }

  const response = await fetch(path, {
    method,
    headers,
    body: bodyStr,
    signal: options.signal,
    credentials: 'same-origin',
  });

  if (response.status === 204) {
    return undefined as T;
  }

  let data: unknown = null;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const errBody = data as Partial<ApiErrorResponse> | null;
    const code = errBody?.error?.code ?? `HTTP_${response.status}`;

    if (response.status === 401 && code === 'OWNER_AUTH_REQUIRED') {
      clearCsrfToken();
      onOwnerAuthRequired?.();
    }

    const retryAfterSeconds =
      response.status === 429
        ? parseRetryAfterSeconds(response.headers.get('retry-after'))
        : undefined;

    const message =
      errBody?.error?.message ??
      (response.status === 502 || response.status === 503
        ? 'No se puede conectar con el servidor de Black Music.'
        : `Error en la solicitud (${response.status})`);
    throw new ApiError(response.status, code, message, retryAfterSeconds);
  }

  return data as T;
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      sp.set(key, String(value));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export const api = {
  // Health
  health(): Promise<{ ok?: boolean; status?: string }> {
    return request('/api/health');
  },

  // Owner Auth (PHP Private Hosting Gate)
  getOwnerStatus(): Promise<OwnerStatus> {
    return request<OwnerStatus>('/api/owner/status');
  },

  ownerSetup(payload: {
    username: string;
    password: string;
    rememberMe?: boolean;
  }): Promise<OwnerStatus> {
    return request<OwnerStatus>('/api/owner/setup', {
      method: 'POST',
      body: payload,
    });
  },

  ownerLogin(payload: {
    username: string;
    password: string;
    rememberMe?: boolean;
  }): Promise<OwnerStatus> {
    return request<OwnerStatus>('/api/owner/login', {
      method: 'POST',
      body: payload,
    });
  },

  ownerLogout(): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/api/owner/logout', {
      method: 'POST',
      body: {},
    });
  },

  changeOwnerPassword(payload: {
    currentPassword: string;
    newPassword: string;
  }): Promise<OwnerStatus> {
    return request<OwnerStatus>('/api/owner/password', {
      method: 'POST',
      body: payload,
    });
  },

  revokeOwnerSessions(keepCurrent = true): Promise<OwnerStatus | { ok: boolean }> {
    return request<OwnerStatus | { ok: boolean }>('/api/owner/sessions/revoke', {
      method: 'POST',
      body: { keepCurrent },
    });
  },

  async getSecurityLog(limit = 50): Promise<SecurityEvent[]> {
    const qs = buildQuery({ limit });
    const raw = await request<SecurityEvent[] | { events: SecurityEvent[] }>(
      `/api/owner/security-log${qs}`
    );
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === 'object' && 'events' in raw && Array.isArray(raw.events)) {
      return raw.events;
    }
    return [];
  },

  // Google Drive Auth
  getAuthStatus(): Promise<AuthStatus> {
    return request<AuthStatus>('/api/auth/status');
  },

  saveAuthConfig(payload: { clientId: string; clientSecret?: string }): Promise<AuthStatus> {
    const body: { clientId: string; clientSecret?: string } = {
      clientId: payload.clientId,
    };
    if (payload.clientSecret && payload.clientSecret.trim().length > 0) {
      body.clientSecret = payload.clientSecret;
    }
    return request<AuthStatus>('/api/auth/config', {
      method: 'POST',
      body,
    });
  },

  getAuthUrl(): Promise<{ url: string }> {
    return request<{ url: string }>('/api/auth/url');
  },

  logout(clearCredentials = false): Promise<AuthStatus | { ok: boolean }> {
    return request('/api/auth/logout', {
      method: 'POST',
      body: { clearCredentials },
    });
  },

  // Google Drive
  async getDriveFolders(params: {
    parentId?: string;
    q?: string;
    pageToken?: string;
  } = {}): Promise<DriveFoldersResponse> {
    const trimmedQ = params.q?.trim();
    const qs = buildQuery({
      parentId: params.parentId ?? (trimmedQ ? undefined : 'root'),
      q: trimmedQ || undefined,
      pageToken: params.pageToken,
    });
    const raw = await request<DriveFoldersResponse | DriveFolder[] | { items: DriveFolder[]; nextPageToken?: string | null }>(
      `/api/drive/folders${qs}`
    );
    if (Array.isArray(raw)) {
      return { folders: raw, nextPageToken: null };
    }
    if ('folders' in raw && Array.isArray(raw.folders)) {
      return { folders: raw.folders, nextPageToken: raw.nextPageToken ?? null };
    }
    if ('items' in raw && Array.isArray(raw.items)) {
      return { folders: raw.items, nextPageToken: raw.nextPageToken ?? null };
    }
    return { folders: [], nextPageToken: null };
  },

  selectDriveFolder(payload: {
    folderId: string;
    folderName: string;
  }): Promise<{ selectedFolder: { id: string; name: string } }> {
    return request<{ selectedFolder: { id: string; name: string } }>('/api/drive/folder', {
      method: 'POST',
      body: payload,
    });
  },

  startSync(signal?: AbortSignal): Promise<SyncStatus> {
    return request<SyncStatus>('/api/drive/sync', {
      method: 'POST',
      body: {},
      signal,
    });
  },

  cancelSync(): Promise<SyncStatus> {
    return request<SyncStatus>('/api/drive/sync/cancel', {
      method: 'POST',
      body: {},
    });
  },

  getSyncStatus(): Promise<SyncStatus> {
    return request<SyncStatus>('/api/drive/sync/status');
  },

  // Tracks & Library
  async getTracks(params: TracksQueryParams = {}): Promise<{ tracks: Track[]; total: number }> {
    const qs = buildQuery({
      q: params.q,
      artist: params.artist,
      album: params.album,
      favorite: params.favorite ? 'true' : undefined,
      sort: params.sort,
      order: params.order,
      limit: params.limit,
      offset: params.offset,
    });
    const raw = await request<
      Track[] | { tracks: Track[]; total?: number } | { items: Track[]; total?: number }
    >(`/api/tracks${qs}`);

    if (Array.isArray(raw)) {
      return { tracks: raw, total: raw.length };
    }
    if ('tracks' in raw && Array.isArray(raw.tracks)) {
      return { tracks: raw.tracks, total: raw.total ?? raw.tracks.length };
    }
    if ('items' in raw && Array.isArray(raw.items)) {
      return { tracks: raw.items, total: raw.total ?? raw.items.length };
    }
    return { tracks: [], total: 0 };
  },

  async getTrack(id: string): Promise<Track> {
    const raw = await request<Track | { track: Track }>(`/api/tracks/${encodeURIComponent(id)}`);
    return 'track' in raw ? raw.track : raw;
  },

  async toggleFavorite(id: string, isFavorite?: boolean): Promise<Track> {
    const raw = await request<Track | { track: Track }>(
      `/api/tracks/${encodeURIComponent(id)}/favorite`,
      {
        method: 'POST',
        body: isFavorite === undefined ? {} : { isFavorite },
      }
    );
    return 'track' in raw ? raw.track : raw;
  },

  async recordPlay(id: string, durationMs?: number): Promise<Track | { ok: boolean }> {
    const body =
      durationMs !== undefined && Number.isFinite(durationMs) && durationMs > 0
        ? { durationMs: Math.round(durationMs) }
        : {};
    const raw = await request<Track | { track: Track } | { ok: boolean }>(
      `/api/tracks/${encodeURIComponent(id)}/play`,
      {
        method: 'POST',
        body,
      }
    );
    if (raw && typeof raw === 'object' && 'track' in raw) {
      return raw.track;
    }
    return raw;
  },

  getLibraryStats(): Promise<LibraryStats> {
    return request<LibraryStats>('/api/library/stats');
  },

  // Playlists
  async getPlaylists(): Promise<Playlist[]> {
    const raw = await request<Playlist[] | { playlists: Playlist[] } | { items: Playlist[] }>(
      '/api/playlists'
    );
    if (Array.isArray(raw)) return raw;
    if ('playlists' in raw && Array.isArray(raw.playlists)) return raw.playlists;
    if ('items' in raw && Array.isArray(raw.items)) return raw.items;
    return [];
  },

  async getPlaylist(id: string): Promise<PlaylistDetail> {
    const raw = await request<PlaylistDetail | { playlist: PlaylistDetail }>(
      `/api/playlists/${encodeURIComponent(id)}`
    );
    return 'playlist' in raw ? raw.playlist : raw;
  },

  async createPlaylist(payload: {
    name: string;
    description?: string;
    coverColor?: string;
  }): Promise<Playlist> {
    const raw = await request<Playlist | { playlist: Playlist }>('/api/playlists', {
      method: 'POST',
      body: payload,
    });
    return 'playlist' in raw ? raw.playlist : raw;
  },

  async updatePlaylist(
    id: string,
    payload: { name?: string; description?: string; coverColor?: string }
  ): Promise<Playlist> {
    const raw = await request<Playlist | { playlist: Playlist }>(
      `/api/playlists/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: payload,
      }
    );
    return 'playlist' in raw ? raw.playlist : raw;
  },

  deletePlaylist(id: string): Promise<void> {
    return request<void>(`/api/playlists/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      body: {},
    });
  },

  addTrackToPlaylist(playlistId: string, trackId: string): Promise<PlaylistDetail | { ok: boolean }> {
    return request(`/api/playlists/${encodeURIComponent(playlistId)}/tracks`, {
      method: 'POST',
      body: { trackId },
    });
  },

  removeTrackFromPlaylist(playlistId: string, trackId: string): Promise<void> {
    return request<void>(
      `/api/playlists/${encodeURIComponent(playlistId)}/tracks/${encodeURIComponent(trackId)}`,
      {
        method: 'DELETE',
        body: {},
      }
    );
  },

  // History
  async getHistory(limit = 50, dedupe = true): Promise<HistoryItem[]> {
    const qs = buildQuery({ limit, dedupe: dedupe ? 'true' : 'false' });
    const raw = await request<HistoryItem[] | { history: HistoryItem[] } | { items: HistoryItem[] }>(
      `/api/history${qs}`
    );
    if (Array.isArray(raw)) return raw;
    if ('history' in raw && Array.isArray(raw.history)) return raw.history;
    if ('items' in raw && Array.isArray(raw.items)) return raw.items;
    return [];
  },
};
