<?php
declare(strict_types=1);

namespace BlackMusic\Db;

use PDO;

final class Schema
{
    /**
     * @return list<string>
     */
    public static function statements(): array
    {
        return [
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS owners (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                username TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                is_encrypted INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            )
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS tracks (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                album TEXT NOT NULL,
                track_number INTEGER DEFAULT NULL,
                disc_number INTEGER DEFAULT NULL,
                mime_type TEXT NOT NULL,
                size_bytes INTEGER NOT NULL DEFAULT 0,
                duration_ms INTEGER,
                folder_id TEXT NOT NULL,
                folder_path TEXT NOT NULL DEFAULT '',
                thumbnail_url TEXT,
                md5_checksum TEXT,
                is_favorite INTEGER NOT NULL DEFAULT 0,
                play_count INTEGER NOT NULL DEFAULT 0,
                last_played_at TEXT,
                drive_modified_time TEXT,
                is_available INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS playlists (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                cover_color TEXT NOT NULL DEFAULT '#1DB954',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS playlist_tracks (
                playlist_id TEXT NOT NULL,
                track_id TEXT NOT NULL,
                position INTEGER NOT NULL,
                added_at TEXT NOT NULL,
                PRIMARY KEY (playlist_id, track_id),
                FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
                FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
            )
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS play_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                track_id TEXT NOT NULL,
                played_at TEXT NOT NULL,
                FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
            )
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS oauth_states (
                state TEXT PRIMARY KEY,
                owner_id INTEGER NOT NULL,
                code_verifier_enc TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL
            )
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS auth_rate_limits (
                bucket_key TEXT PRIMARY KEY,
                attempts INTEGER NOT NULL DEFAULT 0,
                first_attempt_at INTEGER NOT NULL,
                locked_until INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL
            )
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS security_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_type TEXT NOT NULL,
                ip TEXT NOT NULL,
                user_agent TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS remember_tokens (
                selector TEXT PRIMARY KEY,
                validator_hash TEXT NOT NULL,
                owner_id INTEGER NOT NULL,
                session_version INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                created_at TEXT NOT NULL,
                rotated_at INTEGER DEFAULT NULL
            )
            SQL,
            'CREATE INDEX IF NOT EXISTS idx_tracks_available_title ON tracks(is_available, title)',
            'CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist)',
            'CREATE INDEX IF NOT EXISTS idx_tracks_album ON tracks(album)',
            'CREATE INDEX IF NOT EXISTS idx_tracks_favorite ON tracks(is_favorite)',
            'CREATE INDEX IF NOT EXISTS idx_playlist_tracks_position ON playlist_tracks(playlist_id, position)',
            'CREATE INDEX IF NOT EXISTS idx_play_history_played_at ON play_history(played_at DESC)',
            'CREATE INDEX IF NOT EXISTS idx_play_history_track_id ON play_history(track_id)',
            'CREATE INDEX IF NOT EXISTS idx_oauth_states_expires_at ON oauth_states(expires_at)',
            'CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_locked_until ON auth_rate_limits(locked_until)',
            'CREATE INDEX IF NOT EXISTS idx_security_events_created ON security_events(id DESC)',
            'CREATE INDEX IF NOT EXISTS idx_remember_tokens_expires ON remember_tokens(expires_at)',
        ];
    }

    /**
     * Idempotent incremental schema migrations for existing SQLite databases.
     */
    public static function migrate(PDO $pdo): void
    {
        $stmt = $pdo->query('PRAGMA table_info(remember_tokens)');
        $columns = $stmt !== false ? $stmt->fetchAll() : [];
        $hasRotatedAt = false;
        foreach ($columns as $col) {
            if (is_array($col) && (($col['name'] ?? '') === 'rotated_at')) {
                $hasRotatedAt = true;
                break;
            }
        }
        if (!$hasRotatedAt) {
            $pdo->exec('ALTER TABLE remember_tokens ADD COLUMN rotated_at INTEGER DEFAULT NULL');
        }

        $trackStmt = $pdo->query('PRAGMA table_info(tracks)');
        $trackCols = $trackStmt !== false ? $trackStmt->fetchAll() : [];
        $hasTrackNumber = false;
        $hasDiscNumber = false;
        foreach ($trackCols as $col) {
            if (!is_array($col)) {
                continue;
            }
            $colName = (string) ($col['name'] ?? '');
            if ($colName === 'track_number') {
                $hasTrackNumber = true;
            } elseif ($colName === 'disc_number') {
                $hasDiscNumber = true;
            }
        }

        $addedTrackOrderCols = false;
        if (!$hasTrackNumber) {
            $pdo->exec('ALTER TABLE tracks ADD COLUMN track_number INTEGER DEFAULT NULL');
            $addedTrackOrderCols = true;
        }
        if (!$hasDiscNumber) {
            $pdo->exec('ALTER TABLE tracks ADD COLUMN disc_number INTEGER DEFAULT NULL');
            $addedTrackOrderCols = true;
        }

        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_tracks_album_order ON tracks(album, disc_number, track_number)');

        if ($addedTrackOrderCols) {
            $rows = $pdo->query('SELECT id, name, folder_path FROM tracks')->fetchAll();
            if ($rows !== []) {
                $upd = $pdo->prepare('UPDATE tracks SET track_number = ?, disc_number = ? WHERE id = ?');
                $pdo->beginTransaction();
                try {
                    foreach ($rows as $row) {
                        if (!is_array($row)) {
                            continue;
                        }
                        $pos = \BlackMusic\Services\SyncService::extractTrackPosition(
                            (string) ($row['name'] ?? ''),
                            (string) ($row['folder_path'] ?? '')
                        );
                        if ($pos['trackNumber'] !== null || $pos['discNumber'] !== null) {
                            $upd->execute([$pos['trackNumber'], $pos['discNumber'], (string) $row['id']]);
                        }
                    }
                    $pdo->commit();
                } catch (\Throwable $e) {
                    if ($pdo->inTransaction()) {
                        $pdo->rollBack();
                    }
                    throw $e;
                }
            }
        }
    }
}
