#!/usr/bin/env php
<?php
declare(strict_types=1);

/**
 * Idempotent CLI migrator: copies an existing Black Music SQLite database
 * (black-music.db) into MySQL / MariaDB while preserving encrypted OAuth tokens,
 * owner credentials, tracks, favorites, playlists, play history, security log,
 * and active remember-me tokens.
 *
 * Usage:
 *   php php/scripts/migrate-sqlite-to-mysql.php --storage-dir=/path/to/black-music-storage [--sqlite=/path/to/black-music.db] [--dry-run]
 *
 * Requires DB_DRIVER=mysql and DB_HOST / DB_DATABASE / DB_USERNAME / DB_PASSWORD
 * in environment or in <storage-dir>/.env.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit("CLI only\n");
}

$phpRoot = dirname(__DIR__);
require_once $phpRoot . '/src/Autoload.php';
\BlackMusic\Autoload::register($phpRoot . '/src');

use BlackMusic\Config;
use BlackMusic\Db\Database;
use BlackMusic\Db\Schema;

$opts = getopt('', ['storage-dir:', 'sqlite::', 'dry-run']);
$storageDir = isset($opts['storage-dir']) && is_string($opts['storage-dir'])
    ? rtrim($opts['storage-dir'], "/\\")
    : ($phpRoot . '/storage');
$dryRun = array_key_exists('dry-run', $opts);

$config = Config::fromEnvironment($storageDir, $phpRoot . '/public');
if ($config->dbDriver !== 'mysql') {
    fwrite(STDERR, "[migrate] ERROR: Set DB_DRIVER=mysql (plus DB_DATABASE, DB_USERNAME, DB_PASSWORD) in env or {$storageDir}/.env before running migration.\n");
    exit(1);
}

$sqlitePath = isset($opts['sqlite']) && is_string($opts['sqlite']) && $opts['sqlite'] !== ''
    ? $opts['sqlite']
    : $config->dbPath;

if (!is_file($sqlitePath) || !is_readable($sqlitePath)) {
    fwrite(STDERR, "[migrate] ERROR: Source SQLite database not found or unreadable: {$sqlitePath}\n");
    exit(1);
}

fwrite(STDOUT, "[migrate] Source SQLite: {$sqlitePath}\n");
fwrite(STDOUT, sprintf(
    "[migrate] Target MySQL : %s:%d/%s (user=%s)%s\n",
    $config->dbSocket !== '' ? $config->dbSocket : $config->dbHost,
    $config->dbPort,
    $config->dbDatabase,
    $config->dbUsername,
    $dryRun ? ' [DRY-RUN]' : ''
));

$sqlite = new PDO('sqlite:' . $sqlitePath, null, null, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    PDO::ATTR_EMULATE_PREPARES => false,
]);

// Ensure source schema has latest columns (e.g. rotated_at, track_number, disc_number)
foreach (Schema::statementsForDriver('sqlite') as $sql) {
    $sqlite->exec($sql);
}
Schema::migrate($sqlite);

// Connect to target MySQL and initialize schema
$targetDb = new Database($config);
$mysql = $targetDb->pdo();

$tables = [
    'owners' => ['id', 'username', 'password_hash', 'created_at', 'updated_at'],
    'settings' => ['key', 'value', 'is_encrypted', 'updated_at'],
    'tracks' => [
        'id', 'name', 'title', 'artist', 'album', 'track_number', 'disc_number',
        'mime_type', 'size_bytes', 'duration_ms', 'folder_id', 'folder_path',
        'thumbnail_url', 'md5_checksum', 'is_favorite', 'play_count',
        'last_played_at', 'drive_modified_time', 'is_available', 'created_at', 'updated_at',
    ],
    'playlists' => ['id', 'name', 'description', 'cover_color', 'created_at', 'updated_at'],
    'playlist_tracks' => ['playlist_id', 'track_id', 'position', 'added_at'],
    'play_history' => ['id', 'track_id', 'played_at'],
    'security_events' => ['id', 'event_type', 'ip', 'user_agent', 'created_at'],
    'remember_tokens' => ['selector', 'validator_hash', 'owner_id', 'session_version', 'expires_at', 'created_at', 'rotated_at'],
];

$totals = [];
foreach ($tables as $table => $cols) {
    $colList = implode(', ', array_map(static fn (string $c): string => '`' . $c . '`', $cols));
    $rows = $sqlite->query("SELECT {$colList} FROM `{$table}`")->fetchAll();
    $count = count($rows);
    $totals[$table] = $count;

    if ($dryRun || $count === 0) {
        fwrite(STDOUT, sprintf("  - %-16s %d row(s)%s\n", $table, $count, $dryRun ? ' (dry-run)' : ''));
        continue;
    }

    $placeholders = implode(', ', array_fill(0, count($cols), '?'));
    $updatePairs = implode(', ', array_map(
        static fn (string $c): string => "`{$c}` = VALUES(`{$c}`)",
        $cols
    ));
    $sql = "INSERT INTO `{$table}` ({$colList}) VALUES ({$placeholders}) ON DUPLICATE KEY UPDATE {$updatePairs}";
    $stmt = $mysql->prepare($sql);

    $mysql->beginTransaction();
    try {
        foreach ($rows as $row) {
            if (!is_array($row)) {
                continue;
            }
            $values = [];
            foreach ($cols as $c) {
                $values[] = $row[$c] ?? null;
            }
            $stmt->execute($values);
        }
        $mysql->commit();
    } catch (\Throwable $e) {
        if ($mysql->inTransaction()) {
            $mysql->rollBack();
        }
        fwrite(STDERR, "[migrate] ERROR migrating table {$table}: {$e->getMessage()}\n");
        exit(1);
    }

    $targetCount = (int) $mysql->query("SELECT COUNT(*) FROM `{$table}`")->fetchColumn();
    fwrite(STDOUT, sprintf("  - %-16s %d migrated (target count: %d)\n", $table, $count, $targetCount));
}

if (!$dryRun) {
    fwrite(STDOUT, "[migrate] Migration completed cleanly! Keep your existing .master.key intact so encrypted Drive tokens decrypt seamlessly.\n");
} else {
    fwrite(STDOUT, "[migrate] Dry-run complete. Re-run without --dry-run to execute.\n");
}
