import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../middleware/error.js';
import { safeLog } from '../middleware/security.js';
import {
  ALLOWED_AUDIO_MIMES,
  AUDIO_EXTENSION_TO_MIME,
  type SyncStatus,
} from '../types.js';
import { isValidDriveId, type DriveService } from './drive.js';
import type { SettingsService } from './settings.js';

const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
const MAX_SYNC_DEPTH = 10;

interface QueueNode {
  folderId: string;
  folderPath: string;
  depth: number;
}

export function normalizeAudioMime(mimeType: string | undefined, fileName: string): string | null {
  const loweredMime = mimeType?.trim().toLowerCase() ?? '';
  if (ALLOWED_AUDIO_MIMES.has(loweredMime)) {
    return loweredMime;
  }

  // Only fall back to extension matching when Drive's reported MIME is missing,
  // generic binary (application/octet-stream), or an audio/* subtype.
  // Explicit non-audio MIME types (e.g. application/pdf, text/html) MUST be rejected.
  const allowExtensionFallback =
    loweredMime === '' ||
    loweredMime === 'application/octet-stream' ||
    loweredMime.startsWith('audio/');

  if (!allowExtensionFallback) {
    return null;
  }

  const ext = path.extname(fileName).toLowerCase();
  if (ext && Object.prototype.hasOwnProperty.call(AUDIO_EXTENSION_TO_MIME, ext)) {
    return AUDIO_EXTENSION_TO_MIME[ext];
  }

  return null;
}

export function parseTrackMetadata(
  fileName: string,
  folderPath: string
): { title: string; artist: string; album: string } {
  const ext = path.extname(fileName);
  let base = (ext ? fileName.slice(0, -ext.length) : fileName).trim();
  if (!base) {
    base = fileName.trim() || 'Untitled Track';
  }

  // Strip leading track numbers like "01 - ", "01. ", "1) ", or "01 "
  const cleaned = base.replace(/^\d{1,3}\s*(?:[-._)]\s*|\s+(?=\S))/, '').trim() || base;

  const dashParts = cleaned
    .split(/\s+-\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  const pathParts = folderPath
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  let artist = '';
  let album = '';
  let title = cleaned;

  if (dashParts.length >= 3) {
    artist = dashParts[0];
    album = dashParts[1];
    title = dashParts.slice(2).join(' - ');
  } else if (dashParts.length === 2) {
    artist = dashParts[0];
    title = dashParts[1];
  }

  if (!album && pathParts.length >= 1) {
    album = pathParts[pathParts.length - 1];
  }
  if (!artist && pathParts.length >= 2) {
    artist = pathParts[pathParts.length - 2];
  }

  return {
    title: title.slice(0, 300) || 'Untitled Track',
    artist: (artist || 'Unknown Artist').slice(0, 200),
    album: (album || 'Unknown Album').slice(0, 200),
  };
}

export class SyncService {
  private readonly db: DatabaseSync;
  private readonly drive: DriveService;
  private readonly settings: SettingsService;
  private status: SyncStatus;

  constructor(db: DatabaseSync, drive: DriveService, settings: SettingsService) {
    this.db = db;
    this.drive = drive;
    this.settings = settings;

    const folderId = this.settings.get('selected_folder_id');
    const folderName = this.settings.get('selected_folder_name');
    const lastSyncAt = this.settings.get('last_sync_at');

    this.status = {
      status: 'idle',
      folderId,
      folderName,
      startedAt: null,
      finishedAt: null,
      lastSyncAt,
      foldersScanned: 0,
      filesFound: 0,
      tracksAdded: 0,
      tracksUpdated: 0,
      tracksRemoved: 0,
      error: null,
    };
  }

  public getStatus(): SyncStatus {
    const folderId = this.settings.get('selected_folder_id');
    const folderName = this.settings.get('selected_folder_name');
    const lastSyncAt = this.settings.get('last_sync_at');

    return {
      ...this.status,
      folderId: this.status.status === 'syncing' ? this.status.folderId : folderId,
      folderName: this.status.status === 'syncing' ? this.status.folderName : folderName,
      lastSyncAt: lastSyncAt ?? this.status.lastSyncAt,
    };
  }

  public startSync(): SyncStatus {
    if (this.status.status === 'syncing') {
      return this.getStatus();
    }

    const folderId = this.settings.get('selected_folder_id');
    const folderName = this.settings.get('selected_folder_name');

    if (!folderId || !folderName) {
      throw new AppError(
        400,
        'NO_FOLDER_SELECTED',
        'Please select a Google Drive music folder before syncing'
      );
    }

    const startedAt = new Date().toISOString();
    this.status = {
      status: 'syncing',
      folderId,
      folderName,
      startedAt,
      finishedAt: null,
      lastSyncAt: this.settings.get('last_sync_at'),
      foldersScanned: 0,
      filesFound: 0,
      tracksAdded: 0,
      tracksUpdated: 0,
      tracksRemoved: 0,
      error: null,
    };

    void this.runSync(folderId);
    return this.getStatus();
  }

  private async runSync(rootFolderId: string): Promise<void> {
    const visitedFolderIds = new Set<string>();
    const seenTrackIds = new Set<string>();
    const queue: QueueNode[] = [{ folderId: rootFolderId, folderPath: '', depth: 0 }];

    const checkExistingStmt = this.db.prepare('SELECT id FROM tracks WHERE id = ?');
    const upsertStmt = this.db.prepare(
      `INSERT INTO tracks (
        id, name, title, artist, album, mime_type, size_bytes, duration_ms,
        folder_id, folder_path, thumbnail_url, md5_checksum,
        is_favorite, play_count, last_played_at, drive_modified_time,
        is_available, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, NULL,
        ?, ?, NULL, ?,
        0, 0, NULL, ?,
        1, ?, ?
      )
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        title = excluded.title,
        artist = excluded.artist,
        album = excluded.album,
        mime_type = excluded.mime_type,
        size_bytes = excluded.size_bytes,
        folder_id = excluded.folder_id,
        folder_path = excluded.folder_path,
        md5_checksum = excluded.md5_checksum,
        drive_modified_time = excluded.drive_modified_time,
        is_available = 1,
        updated_at = excluded.updated_at`
    );

    try {
      while (queue.length > 0) {
        const current = queue.shift()!;
        if (current.depth > MAX_SYNC_DEPTH) {
          continue;
        }
        if (visitedFolderIds.has(current.folderId)) {
          continue;
        }
        visitedFolderIds.add(current.folderId);
        this.status.foldersScanned += 1;

        let pageToken: string | undefined;
        do {
          const page = await this.drive.listFolderChildren(current.folderId, pageToken);
          pageToken = page.nextPageToken ?? undefined;

          for (const file of page.files) {
            if (!isValidDriveId(file.id)) {
              continue;
            }

            if (file.mimeType === FOLDER_MIME_TYPE) {
              if (current.depth < MAX_SYNC_DEPTH && !visitedFolderIds.has(file.id)) {
                const childPath = current.folderPath
                  ? `${current.folderPath}/${file.name}`
                  : file.name;
                queue.push({
                  folderId: file.id,
                  folderPath: childPath,
                  depth: current.depth + 1,
                });
              }
              continue;
            }

            const normalizedMime = normalizeAudioMime(file.mimeType, file.name);
            if (!normalizedMime) {
              continue;
            }

            this.status.filesFound += 1;
            seenTrackIds.add(file.id);

            const metadata = parseTrackMetadata(file.name, current.folderPath);
            const sizeBytes = file.size ? Math.max(0, Number.parseInt(file.size, 10) || 0) : 0;
            const now = new Date().toISOString();
            const existed = Boolean(checkExistingStmt.get(file.id));

            upsertStmt.run(
              file.id,
              file.name.slice(0, 500),
              metadata.title,
              metadata.artist,
              metadata.album,
              normalizedMime,
              sizeBytes,
              current.folderId,
              current.folderPath.slice(0, 1000),
              file.md5Checksum ?? null,
              file.modifiedTime ?? null,
              now,
              now
            );

            if (existed) {
              this.status.tracksUpdated += 1;
            } else {
              this.status.tracksAdded += 1;
            }
          }
        } while (pageToken);
      }

      // Mark tracks that are no longer present in the synced folder tree as unavailable
      const availableRows = this.db
        .prepare('SELECT id FROM tracks WHERE is_available = 1')
        .all() as Array<{ id: string }>;

      const markUnavailableStmt = this.db.prepare(
        'UPDATE tracks SET is_available = 0, updated_at = ? WHERE id = ?'
      );
      const finishedAt = new Date().toISOString();

      let removed = 0;
      for (const row of availableRows) {
        if (!seenTrackIds.has(row.id)) {
          markUnavailableStmt.run(finishedAt, row.id);
          removed += 1;
        }
      }

      this.settings.set('last_sync_at', finishedAt);

      this.status = {
        ...this.status,
        status: 'completed',
        finishedAt,
        lastSyncAt: finishedAt,
        tracksRemoved: removed,
        error: null,
      };
    } catch (err) {
      const finishedAt = new Date().toISOString();
      const message =
        err instanceof AppError ? err.message : 'Folder synchronization failed due to an upstream error';

      safeLog('error', 'Drive folder sync failed', {
        code: err instanceof AppError ? err.code : 'SYNC_ERROR',
      });

      this.status = {
        ...this.status,
        status: 'error',
        finishedAt,
        error: message,
      };
    }
  }
}
