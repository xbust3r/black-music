export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
  };
}

export interface OwnerStatus {
  setupRequired: boolean;
  authenticated: boolean;
  username: string | null;
  csrfToken: string | null;
  rememberMe?: boolean;
}

export interface SecurityEvent {
  id: number;
  eventType: string;
  ip: string;
  userAgent: string;
  createdAt: string;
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

export interface DriveFoldersResponse {
  folders: DriveFolder[];
  nextPageToken: string | null;
}

export interface SyncStatus {
  status: 'idle' | 'syncing' | 'completed' | 'error' | 'cancelled';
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
  trackNumber?: number | null;
  discNumber?: number | null;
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
  artworkUrl?: string | null;
  createdAt: string;
  updatedAt: string;
  isDemo?: boolean;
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

export type RepeatMode = 'off' | 'all' | 'one';

export type TrackSortField = 'trackNumber' | 'title' | 'artist' | 'album' | 'playCount' | 'recent';

export type SortOrder = 'asc' | 'desc';

export interface TracksQueryParams {
  q?: string;
  artist?: string;
  album?: string;
  favorite?: boolean;
  sort?: TrackSortField;
  order?: SortOrder;
  limit?: number;
  offset?: number;
}
