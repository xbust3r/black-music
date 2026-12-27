<?php
declare(strict_types=1);

/**
 * End-to-end MySQL / MariaDB integration test covering all Black Music services,
 * accent-insensitive Spanish search, strict ONLY_FULL_GROUP_BY, transactions,
 * remember-me token rotation/pruning, security log pruning, and SQLite -> MySQL migration.
 *
 * Run with:
 *   TEST_MYSQL_HOST=127.0.0.1 TEST_MYSQL_PORT=3306 TEST_MYSQL_DATABASE=bm_test \
 *   TEST_MYSQL_USERNAME=bm_user TEST_MYSQL_PASSWORD=bm_pass php php/tests/MysqlTest.php
 */

$phpRoot = dirname(__DIR__);
require_once $phpRoot . '/src/Autoload.php';
\BlackMusic\Autoload::register($phpRoot . '/src');

use BlackMusic\Config;
use BlackMusic\Db\Database;
use BlackMusic\Db\Schema;
use BlackMusic\Services\CryptoService;
use BlackMusic\Services\DriveService;
use BlackMusic\Services\LibraryService;
use BlackMusic\Services\OAuthService;
use BlackMusic\Services\OwnerAuthService;
use BlackMusic\Services\PlaylistService;
use BlackMusic\Services\RateLimitService;
use BlackMusic\Services\SecurityLogService;
use BlackMusic\Services\SettingsService;
use BlackMusic\Services\SyncService;

$host = getenv('TEST_MYSQL_HOST') ?: '';
$port = (int) (getenv('TEST_MYSQL_PORT') ?: '3306');
$database = getenv('TEST_MYSQL_DATABASE') ?: '';
$username = getenv('TEST_MYSQL_USERNAME') ?: '';
$password = getenv('TEST_MYSQL_PASSWORD') ?: '';

if ($host === '' || $database === '' || $username === '') {
    fwrite(STDERR, "Set TEST_MYSQL_HOST, TEST_MYSQL_DATABASE, TEST_MYSQL_USERNAME, TEST_MYSQL_PASSWORD to run MysqlTest.\n");
    exit(1);
}

$assertions = 0;
$assertSame = static function (mixed $expected, mixed $actual, string $msg = '') use (&$assertions): void {
    $assertions++;
    if ($expected !== $actual) {
        fwrite(STDERR, sprintf("FAIL [%s]: expected %s, got %s\n", $msg, var_export($expected, true), var_export($actual, true)));
        exit(1);
    }
};
$assertTrue = static function (bool $cond, string $msg = '') use (&$assertions): void {
    $assertions++;
    if (!$cond) {
        fwrite(STDERR, "FAIL [{$msg}]: expected true\n");
        exit(1);
    }
};

$storageDir = sys_get_temp_dir() . '/bm-mysql-test-' . bin2hex(random_bytes(6));
mkdir($storageDir, 0700, true);

putenv('APP_ENV=development');
putenv('APP_URL=http://127.0.0.1:8080');
putenv('DB_DRIVER=mysql');
putenv('DB_HOST=' . $host);
putenv('DB_PORT=' . $port);
putenv('DB_DATABASE=' . $database);
putenv('DB_USERNAME=' . $username);
putenv('DB_PASSWORD=' . $password);

$config = Config::fromEnvironment($storageDir, $phpRoot . '/public');
$assertSame('mysql', $config->dbDriver, 'Config resolves mysql driver');

$db = new Database($config);
$pdo = $db->pdo();

// Enforce strict ONLY_FULL_GROUP_BY just like MySQL 8.0 default
$pdo->exec("SET SESSION sql_mode = 'STRICT_TRANS_TABLES,ONLY_FULL_GROUP_BY,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'");

// Verify idempotent re-init & migration
foreach (Schema::statementsForDriver('mysql') as $sql) {
    $pdo->exec($sql);
}
Schema::migrate($pdo);
$assertTrue(true, 'Schema & migrate idempotent on MySQL');

$crypto = new CryptoService($config);
$settings = new SettingsService($pdo, $crypto);
$securityLog = new SecurityLogService($pdo);
$rateLimit = new RateLimitService($pdo);
$ownerAuth = new OwnerAuthService($pdo, $config, $rateLimit, $settings, $securityLog);
$oauth = new OAuthService($pdo, $config, $settings, $crypto);
$drive = new DriveService($oauth, $config);
$sync = new SyncService($pdo, $drive, $settings, $config);
$library = new LibraryService($pdo, $settings);
$playlists = new PlaylistService($pdo);

// 1. SettingsService (plaintext + AES-256-GCM encrypted with backticked `key`)
$settings->set('selected_folder_name', 'Música Privada');
$assertSame('Música Privada', $settings->get('selected_folder_name'), 'Plaintext setting round-trip');
$settings->set('selected_folder_name', 'Música Actualizada');
$assertSame('Música Actualizada', $settings->get('selected_folder_name'), 'Plaintext setting upsert');
$settings->set('google_refresh_token', 'TEST-REFRESH-TOKEN-123456');
$assertSame('TEST-REFRESH-TOKEN-123456', $settings->get('google_refresh_token'), 'Encrypted setting round-trip');

// 2. OwnerAuthService + Remember-Me 30d + Grace Window + 10-token cap + bumpSessionVersion
$setup = $ownerAuth->setupOwner('owner_mysql', 'SuperStrongPass!2026', true, '127.0.0.1', 'TestUA', true);
$assertTrue($setup['authenticated'], 'Owner setup authenticated');
$assertTrue($setup['rememberMe'], 'Owner setup issued rememberMe');
$firstCookie = $ownerAuth->getLastIssuedRememberCookie();
$assertTrue(is_string($firstCookie) && str_contains($firstCookie, ':'), 'Remember cookie issued');

$resetSession = static function (): void {
    $_SESSION = [];
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_write_close();
    }
};

// Simulate parallel remember-me restore + 15s grace window
$resetSession();
$_COOKIE = ['__Host-bm_remember' => $firstCookie];
$restoredId = $ownerAuth->getAuthenticatedOwnerId(true, null, '127.0.0.1', 'TestUA');
$assertSame(1, $restoredId, 'First remember cookie restores owner');
$rotatedCookie = $ownerAuth->getLastIssuedRememberCookie();
$assertTrue(is_string($rotatedCookie) && $rotatedCookie !== $firstCookie, 'Remember cookie rotated');

// Concurrent second request with old cookie within 15s grace window
$resetSession();
$_COOKIE = ['__Host-bm_remember' => $firstCookie];
$graceId = $ownerAuth->getAuthenticatedOwnerId(true, null, '127.0.0.1', 'TestUA');
$assertSame(1, $graceId, 'Concurrent grace request succeeds on MySQL');
$_COOKIE = [];

// Issue > 10 tokens to verify MySQL pruning without rowid
for ($i = 0; $i < 12; $i++) {
    $resetSession();
    $ownerAuth->login('owner_mysql', 'SuperStrongPass!2026', '127.0.0.1', true, 'Device-' . $i, true);
}
$activeTokens = (int) $pdo->query('SELECT COUNT(*) FROM remember_tokens WHERE rotated_at IS NULL')->fetchColumn();
$assertSame(10, $activeTokens, 'Remember tokens pruned to MAX_REMEMBER_TOKENS=10 on MySQL');

$newVer = $ownerAuth->bumpSessionVersion();
$assertSame(2, $newVer, 'bumpSessionVersion increments atomically on MySQL');

// 3. RateLimitService (FOR UPDATE + upsert + lockout)
for ($i = 0; $i < 5; $i++) {
    $retry = $rateLimit->recordFailure(['ip:10.0.0.1']);
}
$assertTrue($rateLimit->checkLocked(['ip:10.0.0.1']) > 0, 'Rate limit locks after 5 attempts');
$rateLimit->clear(['ip:10.0.0.1']);
$assertSame(0, $rateLimit->checkLocked(['ip:10.0.0.1']), 'Rate limit clears');

// 4. OAuthService state create + atomic consumeState
$settings->set('google_client_id', 'test-client-id.apps.googleusercontent.com');
$settings->set('google_client_secret', 'TEST-SECRET-VALUE-999');
$authUrl = $oauth->generateAuthUrl(1);
parse_str((string) parse_url($authUrl, PHP_URL_QUERY), $qParams);
$state = (string) ($qParams['state'] ?? '');
$assertTrue($state !== '', 'OAuth state generated');
$verifier = $oauth->consumeState($state, 1);
$assertTrue(strlen($verifier) >= 32, 'OAuth state consumed atomically on MySQL');

// 5. SyncService + LibraryService (accent-insensitive Spanish search, literal ESCAPE '!', trackNumber order)
$sync->upsertDiscoveredFile(
    ['id' => 'drvTrack0000010', 'name' => '10 - Pequeños Sueños.mp3', 'mimeType' => 'audio/mpeg', 'size' => 4200000],
    'drvFolder000001',
    'Árbol/Guau!'
);
$sync->upsertDiscoveredFile(
    ['id' => 'drvTrack0000002', 'name' => '02 - El Fantasma (100% En Vivo).mp3', 'mimeType' => 'audio/mpeg', 'size' => 3800000],
    'drvFolder000001',
    'Árbol/Guau!'
);
$sync->upsertDiscoveredFile(
    ['id' => 'drvTrack0000001', 'name' => '01 - Canción Inicial.mp3', 'mimeType' => 'audio/mpeg', 'size' => 3100000],
    'drvFolder000001',
    'Árbol/Guau!'
);

// Accent-insensitive search: "arbol" matches "Árbol", "cancion" matches "Canción"
$searchArbol = $library->listTracks(['q' => 'arbol', 'sort' => 'trackNumber']);
$assertSame(3, $searchArbol['total'], 'MySQL utf8mb4_unicode_ci finds "Árbol" when searching "arbol"');
$assertSame(1, $searchArbol['tracks'][0]['trackNumber'], 'Track 1 first');
$assertSame(2, $searchArbol['tracks'][1]['trackNumber'], 'Track 2 second');
$assertSame(10, $searchArbol['tracks'][2]['trackNumber'], 'Track 10 third');

$searchCancion = $library->listTracks(['q' => 'cancion']);
$assertSame(1, $searchCancion['total'], 'MySQL finds "Canción" when searching "cancion"');

// Literal % escape test
$searchPct = $library->listTracks(['q' => '100%']);
$assertSame(1, $searchPct['total'], 'ESCAPE ! matches literal 100% without wildcard bleed');

// Favorites, play history, playlists under ONLY_FULL_GROUP_BY
$library->toggleFavorite('drvTrack0000002', true);
$library->recordPlay('drvTrack0000002', 215000);
$hist = $library->getHistory(10);
$assertSame(1, count($hist), 'Play history recorded on MySQL');
$stats = $library->getStats();
$assertSame(3, $stats['totalTracks'], 'Stats totalTracks');
$assertSame(1, $stats['totalFavorites'], 'Stats totalFavorites');

$pl = $playlists->createPlaylist('Rock Argentino', 'Favoritos de Árbol', '#0066FF');
$playlists->addTrackToPlaylist((string) $pl['id'], 'drvTrack0000001');
$playlists->addTrackToPlaylist((string) $pl['id'], 'drvTrack0000002');
$plList = $playlists->listPlaylists();
$assertSame(1, count($plList), 'listPlaylists works under ONLY_FULL_GROUP_BY');
$assertSame(2, $plList[0]['trackCount'], 'Playlist trackCount accurate');
$playlists->removeTrackFromPlaylist((string) $pl['id'], 'drvTrack0000001');
$plDetail = $playlists->getPlaylistDetail((string) $pl['id']);
$assertSame(1, count($plDetail['tracks']), 'removeTrackFromPlaylist works on MySQL');

// 6. SecurityLogService auto-prune at 100 events
for ($i = 0; $i < 108; $i++) {
    $securityLog->record('login_success', '127.0.0.1', 'Agent ' . $i);
}
$secCount = (int) $pdo->query('SELECT COUNT(*) FROM security_events')->fetchColumn();
$assertSame(100, $secCount, 'SecurityLogService prunes cleanly to 100 rows on MySQL');

// 7. SQLite -> MySQL migration script verification
// Clear MySQL tables, seed a separate SQLite DB with encrypted secret + data, run CLI migrator
$pdo->exec('SET FOREIGN_KEY_CHECKS = 0');
foreach (['playlist_tracks', 'play_history', 'playlists', 'tracks', 'settings', 'owners', 'security_events', 'remember_tokens', 'oauth_states', 'auth_rate_limits'] as $tbl) {
    $pdo->exec("TRUNCATE TABLE `{$tbl}`");
}
$pdo->exec('SET FOREIGN_KEY_CHECKS = 1');

$sqliteStorage = $storageDir . '/src-sqlite';
mkdir($sqliteStorage, 0700, true);
// Copy same .master.key so encrypted tokens stay decryptable after migration
copy($config->masterKeyPath, $sqliteStorage . '/.master.key');
putenv('DB_DRIVER=sqlite');
$sqliteCfg = Config::fromEnvironment($sqliteStorage, $phpRoot . '/public');
$sqliteDb = new Database($sqliteCfg);
$sqlitePdo = $sqliteDb->pdo();
$sqliteCrypto = new CryptoService($sqliteCfg);
$sqliteSettings = new SettingsService($sqlitePdo, $sqliteCrypto);
$sqliteSync = new SyncService($sqlitePdo, new DriveService(new OAuthService($sqlitePdo, $sqliteCfg, $sqliteSettings, $sqliteCrypto), $sqliteCfg), $sqliteSettings, $sqliteCfg);
$sqliteAuth = new OwnerAuthService($sqlitePdo, $sqliteCfg, new RateLimitService($sqlitePdo), $sqliteSettings, new SecurityLogService($sqlitePdo));
$resetSession();
$sqliteAuth->setupOwner('migrated_owner', 'SuperStrongPass!2026', true);
$sqliteSettings->set('google_refresh_token', 'ENCRYPTED-MIGRATED-TOKEN-XYZ');
$sqliteSync->upsertDiscoveredFile(
    ['id' => 'drvMigTrack0001', 'name' => '01 - Migrated Song.mp3', 'mimeType' => 'audio/mpeg', 'size' => 123456],
    'drvFolderMig001',
    'Árbol/Migrado'
);

// Run migrator CLI
putenv('DB_DRIVER=mysql');
$cmd = sprintf(
    'php %s --storage-dir=%s --sqlite=%s',
    escapeshellarg($phpRoot . '/scripts/migrate-sqlite-to-mysql.php'),
    escapeshellarg($storageDir),
    escapeshellarg($sqliteCfg->dbPath)
);
$out = [];
$code = 0;
exec($cmd, $out, $code);
$assertSame(0, $code, 'SQLite -> MySQL migrator exits 0: ' . implode(' | ', $out));

$assertSame('ENCRYPTED-MIGRATED-TOKEN-XYZ', $settings->get('google_refresh_token'), 'Migrated encrypted token decrypts on MySQL');
$migTracks = $library->listTracks(['q' => 'migrado']);
$assertSame(1, $migTracks['total'], 'Migrated track searchable on MySQL');
$assertSame(1, $migTracks['tracks'][0]['trackNumber'], 'Migrated trackNumber preserved');

// Cleanup temp storage
$iter = new RecursiveIteratorIterator(
    new RecursiveDirectoryIterator($storageDir, FilesystemIterator::SKIP_DOTS),
    RecursiveIteratorIterator::CHILD_FIRST
);
foreach ($iter as $file) {
    $file->isDir() ? @rmdir($file->getPathname()) : @unlink($file->getPathname());
}
@rmdir($storageDir);

fwrite(STDOUT, "[PASS] MysqlTest ({$assertions} assertions — including SQLite->MySQL migration)\n");
