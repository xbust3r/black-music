<?php
declare(strict_types=1);

namespace BlackMusic\Db;

use PDO;

final class Schema
{
    /**
     * Backward-compatible alias returning SQLite DDL statements.
     *
     * @return list<string>
     */
    public static function statements(): array
    {
        return self::statementsForDriver('sqlite');
    }

    /**
     * Returns driver-appropriate DDL statements for SQLite or MySQL/MariaDB.
     *
     * @return list<string>
     */
    public static function statementsForDriver(string $driver): array
    {
        if (strtolower($driver) === 'mysql') {
            return self::mysqlStatements();
        }

        return self::sqliteStatements();
    }

    /**
     * @return list<string>
     */
    private static function sqliteStatements(): array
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
                `key` TEXT PRIMARY KEY,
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
     * MySQL 5.7+ / 8.x & MariaDB 10.3+ InnoDB utf8mb4 schema.
     * Indexes are declared inline so repeated initialization never fails on MySQL 8.0
     * (which does not support CREATE INDEX IF NOT EXISTS).
     *
     * @return list<string>
     */
    private static function mysqlStatements(): array
    {
        return [
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS owners (
                id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
                username VARCHAR(191) NOT NULL,
                password_hash VARCHAR(255) NOT NULL,
                created_at VARCHAR(40) NOT NULL,
                updated_at VARCHAR(40) NOT NULL,
                UNIQUE KEY uq_owners_username (username)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS settings (
                `key` VARCHAR(191) NOT NULL PRIMARY KEY,
                value MEDIUMTEXT NOT NULL,
                is_encrypted TINYINT(1) NOT NULL DEFAULT 0,
                updated_at VARCHAR(40) NOT NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS tracks (
                id VARCHAR(191) NOT NULL PRIMARY KEY,
                name VARCHAR(512) NOT NULL,
                title VARCHAR(320) NOT NULL,
                artist VARCHAR(191) NOT NULL,
                album VARCHAR(191) NOT NULL,
                track_number INT DEFAULT NULL,
                disc_number INT DEFAULT NULL,
                mime_type VARCHAR(128) NOT NULL,
                size_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
                duration_ms BIGINT UNSIGNED DEFAULT NULL,
                folder_id VARCHAR(191) NOT NULL,
                folder_path TEXT NOT NULL,
                thumbnail_url VARCHAR(255) DEFAULT NULL,
                md5_checksum VARCHAR(64) DEFAULT NULL,
                is_favorite TINYINT(1) NOT NULL DEFAULT 0,
                play_count INT UNSIGNED NOT NULL DEFAULT 0,
                last_played_at VARCHAR(40) DEFAULT NULL,
                drive_modified_time VARCHAR(64) DEFAULT NULL,
                is_available TINYINT(1) NOT NULL DEFAULT 1,
                created_at VARCHAR(40) NOT NULL,
                updated_at VARCHAR(40) NOT NULL,
                KEY idx_tracks_available_title (is_available, title(191)),
                KEY idx_tracks_artist (artist),
                KEY idx_tracks_album (album),
                KEY idx_tracks_album_order (album, disc_number, track_number),
                KEY idx_tracks_favorite (is_favorite),
                KEY idx_tracks_thumbnail (thumbnail_url(191))
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS playlists (
                id VARCHAR(64) NOT NULL PRIMARY KEY,
                name VARCHAR(191) NOT NULL,
                description TEXT NOT NULL,
                cover_color VARCHAR(16) NOT NULL DEFAULT '#1DB954',
                created_at VARCHAR(40) NOT NULL,
                updated_at VARCHAR(40) NOT NULL,
                KEY idx_playlists_updated_name (updated_at, name)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS playlist_tracks (
                playlist_id VARCHAR(64) NOT NULL,
                track_id VARCHAR(191) NOT NULL,
                position INT NOT NULL,
                added_at VARCHAR(40) NOT NULL,
                PRIMARY KEY (playlist_id, track_id),
                KEY idx_playlist_tracks_position (playlist_id, position),
                CONSTRAINT fk_pt_playlist FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
                CONSTRAINT fk_pt_track FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS play_history (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                track_id VARCHAR(191) NOT NULL,
                played_at VARCHAR(40) NOT NULL,
                KEY idx_play_history_played_at (played_at),
                KEY idx_play_history_track_id (track_id),
                CONSTRAINT fk_ph_track FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS oauth_states (
                state VARCHAR(191) NOT NULL PRIMARY KEY,
                owner_id INT NOT NULL,
                code_verifier_enc TEXT NOT NULL,
                created_at BIGINT NOT NULL,
                expires_at BIGINT NOT NULL,
                KEY idx_oauth_states_expires_at (expires_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS auth_rate_limits (
                bucket_key VARCHAR(191) NOT NULL PRIMARY KEY,
                attempts INT NOT NULL DEFAULT 0,
                first_attempt_at BIGINT NOT NULL,
                locked_until BIGINT NOT NULL DEFAULT 0,
                updated_at BIGINT NOT NULL,
                KEY idx_auth_rate_limits_locked_until (locked_until)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS security_events (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                event_type VARCHAR(64) NOT NULL,
                ip VARCHAR(64) NOT NULL,
                user_agent VARCHAR(255) NOT NULL,
                created_at VARCHAR(40) NOT NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            SQL,
            <<<'SQL'
            CREATE TABLE IF NOT EXISTS remember_tokens (
                selector VARCHAR(64) NOT NULL PRIMARY KEY,
                validator_hash VARCHAR(128) NOT NULL,
                owner_id INT NOT NULL,
                session_version INT NOT NULL,
                expires_at BIGINT NOT NULL,
                created_at VARCHAR(40) NOT NULL,
                rotated_at BIGINT DEFAULT NULL,
                KEY idx_remember_tokens_expires (expires_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            SQL,
        ];
    }

    /**
     * Idempotent incremental schema migrations for existing SQLite and MySQL/MariaDB databases.
     */
    public static function migrate(PDO $pdo): void
    {
        if (Dialect::isMysql($pdo)) {
            self::migrateMysql($pdo);
            return;
        }

        self::migrateSqlite($pdo);
    }

    private static function migrateSqlite(PDO $pdo): void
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
            self::backfillTrackOrder($pdo);
        }
    }

    private static function migrateMysql(PDO $pdo): void
    {
        $hasColumn = static function (string $table, string $column) use ($pdo): bool {
            $stmt = $pdo->prepare(
                'SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?'
            );
            $stmt->execute([$table, $column]);
            return ((int) $stmt->fetchColumn()) > 0;
        };

        $hasIndex = static function (string $table, string $indexName) use ($pdo): bool {
            $stmt = $pdo->prepare(
                'SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?'
            );
            $stmt->execute([$table, $indexName]);
            return ((int) $stmt->fetchColumn()) > 0;
        };

        if (!$hasColumn('remember_tokens', 'rotated_at')) {
            $pdo->exec('ALTER TABLE remember_tokens ADD COLUMN rotated_at BIGINT DEFAULT NULL');
        }

        $addedTrackOrderCols = false;
        if (!$hasColumn('tracks', 'track_number')) {
            $pdo->exec('ALTER TABLE tracks ADD COLUMN track_number INT DEFAULT NULL AFTER album');
            $addedTrackOrderCols = true;
        }
        if (!$hasColumn('tracks', 'disc_number')) {
            $pdo->exec('ALTER TABLE tracks ADD COLUMN disc_number INT DEFAULT NULL AFTER track_number');
            $addedTrackOrderCols = true;
        }
        if (!$hasIndex('tracks', 'idx_tracks_album_order')) {
            $pdo->exec('ALTER TABLE tracks ADD INDEX idx_tracks_album_order (album, disc_number, track_number)');
        }

        if ($addedTrackOrderCols) {
            self::backfillTrackOrder($pdo);
        }
    }

    private static function backfillTrackOrder(PDO $pdo): void
    {
        $rows = $pdo->query('SELECT id, name, folder_path FROM tracks')->fetchAll();
        if ($rows === []) {
            return;
        }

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
