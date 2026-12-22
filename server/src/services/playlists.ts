import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../middleware/error.js';
import type { Playlist, PlaylistDetail, PlaylistTrackItem, TrackRow } from '../types.js';
import { isValidDriveId } from './drive.js';
import { mapTrackRow } from './library.js';

const PLAYLIST_ID_REGEX = /^[a-zA-Z0-9_-]{8,64}$/;
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
const DEFAULT_COVER_COLOR = '#1DB954';

interface PlaylistRow {
  id: string;
  name: string;
  description: string;
  cover_color: string;
  track_count: number;
  total_duration_ms: number;
  created_at: string;
  updated_at: string;
}

function mapPlaylistRow(row: PlaylistRow): Playlist {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    coverColor: row.cover_color,
    trackCount: Number(row.track_count ?? 0),
    totalDurationMs: Number(row.total_duration_ms ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class PlaylistsService {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  private assertValidPlaylistId(id: string): void {
    if (!PLAYLIST_ID_REGEX.test(id)) {
      throw new AppError(400, 'INVALID_PLAYLIST_ID', 'Invalid playlist ID');
    }
  }

  private validateName(name: unknown): string {
    if (typeof name !== 'string') {
      throw new AppError(400, 'INVALID_PLAYLIST', 'Playlist name must be a string');
    }
    const trimmed = name.trim();
    if (trimmed.length === 0 || trimmed.length > 120) {
      throw new AppError(400, 'INVALID_PLAYLIST', 'Playlist name must be 1 to 120 characters');
    }
    return trimmed;
  }

  private validateDescription(description: unknown): string {
    if (description === undefined || description === null) {
      return '';
    }
    if (typeof description !== 'string') {
      throw new AppError(400, 'INVALID_PLAYLIST', 'Playlist description must be a string');
    }
    const trimmed = description.trim();
    if (trimmed.length > 500) {
      throw new AppError(400, 'INVALID_PLAYLIST', 'Playlist description must be <= 500 characters');
    }
    return trimmed;
  }

  private validateCoverColor(coverColor: unknown): string {
    if (coverColor === undefined || coverColor === null || coverColor === '') {
      return DEFAULT_COVER_COLOR;
    }
    if (typeof coverColor !== 'string' || !HEX_COLOR_REGEX.test(coverColor.trim())) {
      throw new AppError(
        400,
        'INVALID_PLAYLIST',
        'coverColor must be a valid 6-digit hex color (e.g. #1DB954)'
      );
    }
    return coverColor.trim();
  }

  public listPlaylists(): Playlist[] {
    const rows = this.db
      .prepare(
        `SELECT
           p.id, p.name, p.description, p.cover_color, p.created_at, p.updated_at,
           COUNT(t.id) AS track_count,
           COALESCE(SUM(COALESCE(t.duration_ms, 0)), 0) AS total_duration_ms
         FROM playlists p
         LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
         LEFT JOIN tracks t ON t.id = pt.track_id AND t.is_available = 1
         GROUP BY p.id
         ORDER BY p.updated_at DESC, p.name COLLATE NOCASE ASC`
      )
      .all() as unknown as PlaylistRow[];

    return rows.map(mapPlaylistRow);
  }

  private getPlaylistSummary(id: string): Playlist {
    this.assertValidPlaylistId(id);
    const row = this.db
      .prepare(
        `SELECT
           p.id, p.name, p.description, p.cover_color, p.created_at, p.updated_at,
           COUNT(t.id) AS track_count,
           COALESCE(SUM(COALESCE(t.duration_ms, 0)), 0) AS total_duration_ms
         FROM playlists p
         LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
         LEFT JOIN tracks t ON t.id = pt.track_id AND t.is_available = 1
         WHERE p.id = ?
         GROUP BY p.id`
      )
      .get(id) as PlaylistRow | undefined;

    if (!row) {
      throw new AppError(404, 'PLAYLIST_NOT_FOUND', 'Playlist not found');
    }

    return mapPlaylistRow(row);
  }

  public getPlaylistDetail(id: string): PlaylistDetail {
    const summary = this.getPlaylistSummary(id);

    const rows = this.db
      .prepare(
        `SELECT pt.position, pt.added_at, t.*
         FROM playlist_tracks pt
         INNER JOIN tracks t ON t.id = pt.track_id
         WHERE pt.playlist_id = ? AND t.is_available = 1
         ORDER BY pt.position ASC, pt.added_at ASC`
      )
      .all(id) as unknown as Array<TrackRow & { position: number; added_at: string }>;

    const tracks: PlaylistTrackItem[] = rows.map((row) => ({
      position: Number(row.position),
      addedAt: row.added_at,
      track: mapTrackRow(row),
    }));

    return {
      ...summary,
      tracks,
    };
  }

  public createPlaylist(input: {
    name: unknown;
    description?: unknown;
    coverColor?: unknown;
  }): Playlist {
    const name = this.validateName(input.name);
    const description = this.validateDescription(input.description);
    const coverColor = this.validateCoverColor(input.coverColor);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO playlists (id, name, description, cover_color, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, name, description, coverColor, now, now);

    return this.getPlaylistSummary(id);
  }

  public updatePlaylist(
    id: string,
    input: { name?: unknown; description?: unknown; coverColor?: unknown }
  ): Playlist {
    const existing = this.getPlaylistSummary(id);

    const name = input.name !== undefined ? this.validateName(input.name) : existing.name;
    const description =
      input.description !== undefined
        ? this.validateDescription(input.description)
        : existing.description;
    const coverColor =
      input.coverColor !== undefined
        ? this.validateCoverColor(input.coverColor)
        : existing.coverColor;

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE playlists
         SET name = ?, description = ?, cover_color = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(name, description, coverColor, now, id);

    return this.getPlaylistSummary(id);
  }

  public deletePlaylist(id: string): void {
    this.assertValidPlaylistId(id);
    const result = this.db.prepare('DELETE FROM playlists WHERE id = ?').run(id);
    if (Number(result.changes) === 0) {
      throw new AppError(404, 'PLAYLIST_NOT_FOUND', 'Playlist not found');
    }
  }

  public addTrackToPlaylist(playlistId: string, trackIdInput: unknown): PlaylistDetail {
    this.getPlaylistSummary(playlistId);

    if (typeof trackIdInput !== 'string' || !isValidDriveId(trackIdInput)) {
      throw new AppError(400, 'INVALID_TRACK_ID', 'Invalid trackId');
    }
    const trackId = trackIdInput;

    const trackRow = this.db
      .prepare('SELECT id FROM tracks WHERE id = ? AND is_available = 1')
      .get(trackId) as { id: string } | undefined;

    if (!trackRow) {
      throw new AppError(404, 'TRACK_NOT_FOUND', 'Track not found');
    }

    const alreadyAdded = this.db
      .prepare('SELECT 1 AS present FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?')
      .get(playlistId, trackId) as { present: number } | undefined;

    if (!alreadyAdded) {
      const posRow = this.db
        .prepare(
          'SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM playlist_tracks WHERE playlist_id = ?'
        )
        .get(playlistId) as { next_pos: number };
      const now = new Date().toISOString();

      this.db
        .prepare(
          `INSERT INTO playlist_tracks (playlist_id, track_id, position, added_at)
           VALUES (?, ?, ?, ?)`
        )
        .run(playlistId, trackId, Number(posRow.next_pos), now);

      this.db
        .prepare('UPDATE playlists SET updated_at = ? WHERE id = ?')
        .run(now, playlistId);
    }

    return this.getPlaylistDetail(playlistId);
  }

  public removeTrackFromPlaylist(playlistId: string, trackId: string): PlaylistDetail {
    this.getPlaylistSummary(playlistId);
    if (!isValidDriveId(trackId)) {
      throw new AppError(400, 'INVALID_TRACK_ID', 'Invalid trackId');
    }

    this.db
      .prepare('DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?')
      .run(playlistId, trackId);

    // Re-normalize positions cleanly
    const remaining = this.db
      .prepare(
        'SELECT track_id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC, added_at ASC'
      )
      .all(playlistId) as Array<{ track_id: string }>;

    const updatePosStmt = this.db.prepare(
      'UPDATE playlist_tracks SET position = ? WHERE playlist_id = ? AND track_id = ?'
    );
    remaining.forEach((row, index) => {
      updatePosStmt.run(index, playlistId, row.track_id);
    });

    const now = new Date().toISOString();
    this.db.prepare('UPDATE playlists SET updated_at = ? WHERE id = ?').run(now, playlistId);

    return this.getPlaylistDetail(playlistId);
  }
}
