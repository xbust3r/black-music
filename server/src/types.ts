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

export const DRIVE_ID_REGEX = /^[a-zA-Z0-9_-]{10,128}$/;

export const ALLOWED_AUDIO_MIMES: ReadonlySet<string> = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/flac',
  'audio/x-flac',
  'audio/ogg',
  'audio/opus',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
]);

export const AUDIO_EXTENSION_TO_MIME: Readonly<Record<string, string>> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.wav': 'audio/wav',
  '.webm': 'audio/webm',
};

export const GOOGLE_DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';

export interface TrackRow {
  id: string;
  name: string;
  title: string;
  artist: string;
  album: string;
  mime_type: string;
  size_bytes: number;
  duration_ms: number | null;
  folder_id: string;
  folder_path: string;
  thumbnail_url: string | null;
  md5_checksum: string | null;
  is_favorite: number;
  play_count: number;
  last_played_at: string | null;
  drive_modified_time: string | null;
  is_available: number;
  created_at: string;
  updated_at: string;
}
