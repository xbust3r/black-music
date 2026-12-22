import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { AppError } from '../middleware/error.js';
import type { HistoryItem, LibraryStats, Track, TrackRow } from '../types.js';
import { isValidDriveId } from './drive.js';
import type { SettingsService } from './settings.js';

const SORT_COLUMN_MAP: Readonly<Record<string, string>> = {
  title: 'title COLLATE NOCASE',
  artist: 'artist COLLATE NOCASE',
  album: 'album COLLATE NOCASE',
  playCount: 'play_count',
  lastPlayedAt: 'last_played_at',
  recent: 'last_played_at',
  sizeBytes: 'size_bytes',
  createdAt: 'created_at',
  modifiedAt: 'drive_modified_time',
};

export function mapTrackRow(row: TrackRow): Track {
  return {
    id: row.id,
    name: row.name,
    title: row.title,
    artist: row.artist,
    album: row.album,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes ?? 0),
    durationMs: row.duration_ms !== null && row.duration_ms !== undefined ? Number(row.duration_ms) : null,
    folderId: row.folder_id,
    folderPath: row.folder_path ?? '',
    isFavorite: row.is_favorite === 1,
    playCount: Number(row.play_count ?? 0),
    lastPlayedAt: row.last_played_at ?? null,
    driveModifiedTime: row.drive_modified_time ?? null,
    streamUrl: `/api/stream/${encodeURIComponent(row.id)}`,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface ListTracksQuery {
  q?: string;
  artist?: string;
  album?: string;
  favorite?: boolean;
  sort?: string;
  order?: string;
  limit?: number;
  offset?: number;
}

export class LibraryService {
  private readonly db: DatabaseSync;
  private readonly settings: SettingsService;

  constructor(db: DatabaseSync, settings: SettingsService) {
    this.db = db;
    this.settings = settings;
  }

  public listTracks(query: ListTracksQuery): {
    tracks: Track[];
    total: number;
    limit: number;
    offset: number;
  } {
    const conditions: string[] = ['is_available = 1'];
    const params: SQLInputValue[] = [];

    if (query.q && query.q.trim().length > 0) {
      const search = query.q.trim();
      if (search.length > 200) {
        throw new AppError(400, 'INVALID_QUERY', 'Search query must be <= 200 characters');
      }
      const likePattern = `%${search.replace(/[%_\\]/g, '\\$&')}%`;
      conditions.push(
        "(title LIKE ? ESCAPE '\\' OR artist LIKE ? ESCAPE '\\' OR album LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\')"
      );
      params.push(likePattern, likePattern, likePattern, likePattern);
    }

    if (query.artist && query.artist.trim().length > 0) {
      const artist = query.artist.trim();
      if (artist.length > 200) {
        throw new AppError(400, 'INVALID_QUERY', 'Artist filter must be <= 200 characters');
      }
      conditions.push('artist = ? COLLATE NOCASE');
      params.push(artist);
    }

    if (query.album && query.album.trim().length > 0) {
      const album = query.album.trim();
      if (album.length > 200) {
        throw new AppError(400, 'INVALID_QUERY', 'Album filter must be <= 200 characters');
      }
      conditions.push('album = ? COLLATE NOCASE');
      params.push(album);
    }

    if (query.favorite === true) {
      conditions.push('is_favorite = 1');
    }

    const whereSql = conditions.join(' AND ');

    // Strict allowlist for ORDER BY column and direction
    const sortKey = query.sort && Object.prototype.hasOwnProperty.call(SORT_COLUMN_MAP, query.sort)
      ? query.sort
      : 'title';
    const orderCol = SORT_COLUMN_MAP[sortKey];
    const orderDir = query.order?.toLowerCase() === 'desc' ? 'DESC' : 'ASC';

    const limit = Math.min(Math.max(1, Math.trunc(query.limit ?? 200)), 1000);
    const offset = Math.max(0, Math.trunc(query.offset ?? 0));

    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS total FROM tracks WHERE ${whereSql}`)
      .get(...params) as { total: number };

    const rows = this.db
      .prepare(
        `SELECT * FROM tracks WHERE ${whereSql} ORDER BY ${orderCol} ${orderDir}, id ASC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as unknown as TrackRow[];

    return {
      tracks: rows.map(mapTrackRow),
      total: Number(countRow?.total ?? 0),
      limit,
      offset,
    };
  }

  public getTrackById(id: string): Track {
    if (!isValidDriveId(id)) {
      throw new AppError(400, 'INVALID_TRACK_ID', 'Invalid track ID format');
    }
    const row = this.db
      .prepare('SELECT * FROM tracks WHERE id = ? AND is_available = 1')
      .get(id) as TrackRow | undefined;

    if (!row) {
      throw new AppError(404, 'TRACK_NOT_FOUND', 'Track not found');
    }

    return mapTrackRow(row);
  }

  public getRawAvailableTrack(id: string): TrackRow | null {
    const row = this.db
      .prepare('SELECT * FROM tracks WHERE id = ? AND is_available = 1')
      .get(id) as TrackRow | undefined;
    return row ?? null;
  }

  public toggleFavorite(id: string, isFavorite?: boolean): Track {
    const existing = this.getTrackById(id);
    const nextValue = typeof isFavorite === 'boolean' ? isFavorite : !existing.isFavorite;
    const now = new Date().toISOString();

    this.db
      .prepare('UPDATE tracks SET is_favorite = ?, updated_at = ? WHERE id = ?')
      .run(nextValue ? 1 : 0, now, id);

    return this.getTrackById(id);
  }

  public recordPlay(id: string, durationMs?: number): Track {
    this.getTrackById(id);
    const now = new Date().toISOString();

    if (
      durationMs !== undefined &&
      (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0 || durationMs > 86_400_000)
    ) {
      throw new AppError(400, 'INVALID_DURATION', 'durationMs must be a valid non-negative number');
    }

    if (typeof durationMs === 'number' && durationMs > 0) {
      this.db
        .prepare(
          `UPDATE tracks
           SET play_count = play_count + 1,
               last_played_at = ?,
               duration_ms = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(now, Math.round(durationMs), now, id);
    } else {
      this.db
        .prepare(
          `UPDATE tracks
           SET play_count = play_count + 1,
               last_played_at = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(now, now, id);
    }

    this.db
      .prepare('INSERT INTO play_history (track_id, played_at) VALUES (?, ?)')
      .run(id, now);

    return this.getTrackById(id);
  }

  public getHistory(limitInput = 50, dedupe = true): HistoryItem[] {
    const limit = Math.min(Math.max(1, Math.trunc(limitInput)), 200);

    if (dedupe) {
      const rows = this.db
        .prepare(
          `SELECT h.id AS history_id, h.played_at, t.*
           FROM play_history h
           INNER JOIN (
             SELECT track_id, MAX(id) AS max_id
             FROM play_history
             GROUP BY track_id
           ) latest ON h.id = latest.max_id
           INNER JOIN tracks t ON t.id = h.track_id
           WHERE t.is_available = 1
           ORDER BY h.played_at DESC, h.id DESC
           LIMIT ?`
        )
        .all(limit) as unknown as Array<TrackRow & { history_id: number; played_at: string }>;

      return rows.map((row) => ({
        historyId: Number(row.history_id),
        playedAt: row.played_at,
        track: mapTrackRow(row),
      }));
    }

    const rows = this.db
      .prepare(
        `SELECT h.id AS history_id, h.played_at, t.*
         FROM play_history h
         INNER JOIN tracks t ON t.id = h.track_id
         WHERE t.is_available = 1
         ORDER BY h.played_at DESC, h.id DESC
         LIMIT ?`
      )
      .all(limit) as unknown as Array<TrackRow & { history_id: number; played_at: string }>;

    return rows.map((row) => ({
      historyId: Number(row.history_id),
      playedAt: row.played_at,
      track: mapTrackRow(row),
    }));
  }

  public getStats(): LibraryStats {
    const trackStats = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_tracks,
           COALESCE(SUM(CASE WHEN is_favorite = 1 THEN 1 ELSE 0 END), 0) AS total_favorites,
           COUNT(DISTINCT LOWER(artist)) AS total_artists,
           COUNT(DISTINCT LOWER(album)) AS total_albums,
           COALESCE(SUM(size_bytes), 0) AS total_size_bytes,
           COALESCE(SUM(COALESCE(duration_ms, 0)), 0) AS total_duration_ms
         FROM tracks
         WHERE is_available = 1`
      )
      .get() as {
      total_tracks: number;
      total_favorites: number;
      total_artists: number;
      total_albums: number;
      total_size_bytes: number;
      total_duration_ms: number;
    };

    const playlistStats = this.db
      .prepare('SELECT COUNT(*) AS total_playlists FROM playlists')
      .get() as { total_playlists: number };

    return {
      totalTracks: Number(trackStats?.total_tracks ?? 0),
      totalFavorites: Number(trackStats?.total_favorites ?? 0),
      totalPlaylists: Number(playlistStats?.total_playlists ?? 0),
      totalArtists: Number(trackStats?.total_artists ?? 0),
      totalAlbums: Number(trackStats?.total_albums ?? 0),
      totalSizeBytes: Number(trackStats?.total_size_bytes ?? 0),
      totalDurationMs: Number(trackStats?.total_duration_ms ?? 0),
      lastSyncAt: this.settings.get('last_sync_at'),
    };
  }
}
