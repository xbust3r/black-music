<?php
declare(strict_types=1);

namespace BlackMusic\Tests;

use BlackMusic\Config;
use BlackMusic\Controllers\StreamController;
use BlackMusic\Http\Request;
use BlackMusic\Http\Response;
use BlackMusic\Services\ArtworkExtractor;
use BlackMusic\Services\DriveService;
use BlackMusic\Services\SyncService;
use RuntimeException;

final class ApiTest extends TestCase
{
    public function run(): void
    {
        $this->testHealthAndFailClosedAuthGate();
        $this->testMutatingGuardsAndCsrfEnforcement();
        $this->testOAuthConfigPkceAndSingleUseState();
        $this->testLibraryTracksPlaylistsHistoryAndStats();
        $this->testStreamValidationAndRangeCapping();
        $this->testSyncMimeNormalizationMetadataAndDriveQueryEscaping();
        $this->testProductionHttpsConfigAndSecurityHeaders();
        $this->testTrustedProxyCidrAndRightmostXForwardedFor();
        $this->testOwnerPasswordRevokeAndSecurityLogEndpoints();
        $this->testCloudflareEdgeHeadersCfConnectingIpAndOriginLock();
        $this->testSyncIncrementalDiffSkip();
        $this->testArtworkExtractorFormatsAndSecurity();
        $this->testSyncFolderCoverDetectionInheritanceAndArtworkEndpoints();
        $this->testBatchedSyncAndDriveBatchValidation();
        $this->testSyncCancelAndRestart();
    }

    private function testHealthAndFailClosedAuthGate(): void
    {
        $this->resetSession();
        $app = $this->createTestApp();

        // GET /api/health returns strictly {"status":"ok"}
        $health = $app->handleApi(Request::create('GET', '/api/health'));
        $this->assertSame(200, $health->statusCode);
        $healthData = json_decode($health->body, true);
        $this->assertSame(['status' => 'ok'], $healthData, '/api/health leaks zero metadata');

        // GET /api/owner/status is public
        $ownerStatus = $app->handleApi(Request::create('GET', '/api/owner/status'));
        $this->assertSame(200, $ownerStatus->statusCode);
        $ownerData = json_decode($ownerStatus->body, true);
        $this->assertTrue($ownerData['setupRequired']);
        $this->assertFalse($ownerData['authenticated']);
        $this->assertSame(null, $ownerData['csrfToken']);

        // Every other /api/* route MUST fail closed with 401 OWNER_AUTH_REQUIRED
        $protectedRoutes = [
            ['GET', '/api/tracks'],
            ['GET', '/api/playlists'],
            ['GET', '/api/history'],
            ['GET', '/api/library/stats'],
            ['GET', '/api/auth/status'],
            ['GET', '/api/auth/url'],
            ['GET', '/api/auth/callback'],
            ['GET', '/api/drive/folders'],
            ['GET', '/api/drive/sync/status'],
            ['GET', '/api/stream/track1234567890'],
        ];

        foreach ($protectedRoutes as [$method, $path]) {
            $res = $app->handleApi(Request::create($method, $path));
            $this->assertSame(401, $res->statusCode, $method . ' ' . $path . ' must return 401');
            $data = json_decode($res->body, true);
            $this->assertSame('OWNER_AUTH_REQUIRED', $data['error']['code']);
        }
    }

    private function testMutatingGuardsAndCsrfEnforcement(): void
    {
        $this->resetSession();
        $app = $this->createTestApp();

        // Missing Content-Type: application/json -> 415
        $r415 = $app->handleApi(Request::create(
            'POST',
            '/api/owner/setup',
            [],
            ['Content-Type' => 'text/plain'],
            '{"username":"owner","password":"StrongPassword!2026"}'
        ));
        $this->assertSame(415, $r415->statusCode);

        // Sec-Fetch-Site: cross-site -> 403
        $rCross = $app->handleApi(Request::create(
            'POST',
            '/api/owner/setup',
            [],
            ['Content-Type' => 'application/json', 'Sec-Fetch-Site' => 'cross-site'],
            '{"username":"owner","password":"StrongPassword!2026"}'
        ));
        $this->assertSame(403, $rCross->statusCode);

        // Untrusted Origin -> 403
        $rOrigin = $app->handleApi(Request::create(
            'POST',
            '/api/owner/setup',
            [],
            ['Content-Type' => 'application/json', 'Origin' => 'https://evil.example'],
            '{"username":"owner","password":"StrongPassword!2026"}'
        ));
        $this->assertSame(403, $rOrigin->statusCode);

        // Body > 100 KB -> 413
        $rBig = $app->handleApi(Request::create(
            'POST',
            '/api/owner/setup',
            [],
            ['Content-Type' => 'application/json'],
            str_repeat('a', Config::MAX_JSON_BODY_BYTES + 10)
        ));
        $this->assertSame(413, $rBig->statusCode);

        // Valid setup succeeds with 201 and returns CSRF token
        $setupRes = $app->handleApi(Request::create(
            'POST',
            '/api/owner/setup',
            [],
            ['Content-Type' => 'application/json', 'Origin' => 'http://127.0.0.1:8080'],
            '{"username":"owner","password":"StrongPassword!2026"}'
        ));
        $this->assertSame(201, $setupRes->statusCode);
        $setupData = json_decode($setupRes->body, true);
        $csrf = (string) $setupData['csrfToken'];
        $this->assertTrue(strlen($csrf) === 64);

        // Authenticated POST without X-CSRF-Token -> 403 CSRF_TOKEN_INVALID
        $noCsrf = $app->handleApi(Request::create(
            'POST',
            '/api/playlists',
            [],
            ['Content-Type' => 'application/json'],
            '{"name":"No CSRF"}'
        ));
        $this->assertSame(403, $noCsrf->statusCode);
        $this->assertSame('CSRF_TOKEN_INVALID', json_decode($noCsrf->body, true)['error']['code']);

        // Authenticated POST with valid X-CSRF-Token -> 201
        $withCsrf = $app->handleApi(Request::create(
            'POST',
            '/api/playlists',
            [],
            ['Content-Type' => 'application/json', 'X-CSRF-Token' => $csrf],
            '{"name":"Midnight Grooves"}'
        ));
        $this->assertSame(201, $withCsrf->statusCode);
    }

    private function testOAuthConfigPkceAndSingleUseState(): void
    {
        $this->resetSession();
        $app = $this->createTestApp();
        $csrf = $this->setupAndGetCsrf($app);

        $cfgRes = $app->handleApi(Request::create(
            'POST',
            '/api/auth/config',
            [],
            ['Content-Type' => 'application/json', 'X-CSRF-Token' => $csrf],
            json_encode([
                'clientId' => '12345.apps.googleusercontent.com',
                'clientSecret' => 'TEST-SECRET-value-999',
            ], JSON_THROW_ON_ERROR)
        ));
        $this->assertSame(200, $cfgRes->statusCode);
        $cfgData = json_decode($cfgRes->body, true);
        $this->assertTrue($cfgData['configured']);
        $this->assertSame('db', $cfgData['configSource']);
        $this->assertTrue($cfgData['hasClientSecret']);
        $this->assertNotContains('TEST-SECRET-value-999', $cfgRes->body, 'Secret never returned in API response');

        $urlRes = $app->handleApi(Request::create('GET', '/api/auth/url'));
        $this->assertSame(200, $urlRes->statusCode);
        $url = (string) json_decode($urlRes->body, true)['url'];
        $this->assertTrue(str_starts_with($url, 'https://accounts.google.com/o/oauth2/v2/auth?'));

        parse_str((string) parse_url($url, PHP_URL_QUERY), $params);
        $this->assertSame('https://www.googleapis.com/auth/drive.readonly', $params['scope']);
        $this->assertSame('S256', $params['code_challenge_method']);
        $this->assertTrue(isset($params['state']) && strlen((string) $params['state']) >= 32);

        // Single-use state bound to owner_id=1 works once, then replay fails
        $state = (string) $params['state'];
        $verifier = $app->oauth->consumeState($state, 1);
        $this->assertTrue(strlen($verifier) >= 32);

        $replay = $app->handleApi(Request::create('GET', '/api/auth/callback', ['state' => $state, 'code' => 'abc']));
        $this->assertSame(400, $replay->statusCode);
        $this->assertSame('INVALID_OAUTH_STATE', json_decode($replay->body, true)['error']['code']);
    }

    private function testLibraryTracksPlaylistsHistoryAndStats(): void
    {
        $this->resetSession();
        $app = $this->createTestApp();
        $csrf = $this->setupAndGetCsrf($app);

        // Seed two tracks directly into SQLite
        $now = gmdate('Y-m-d\TH:i:s\Z');
        $stmt = $app->pdo()->prepare(
            'INSERT INTO tracks (
                id, name, title, artist, album, mime_type, size_bytes, duration_ms,
                folder_id, folder_path, is_favorite, play_count, is_available, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 1, ?, ?)'
        );
        $stmt->execute([
            'driveTrackId0001', '01 - Nina Simone - Feeling Good.mp3', 'Feeling Good',
            'Nina Simone', 'I Put a Spell on You', 'audio/mpeg', 5242880, 174000,
            'folderId000001', 'Jazz/Nina', $now, $now,
        ]);
        $stmt->execute([
            'driveTrackId0002', '02 - Miles Davis - So What.flac', 'So What',
            'Miles Davis', 'Kind of Blue', 'audio/flac', 30000000, 562000,
            'folderId000001', 'Jazz/Miles', $now, $now,
        ]);

        // List & search tracks
        $listRes = $app->handleApi(Request::create('GET', '/api/tracks', ['q' => 'Nina', 'sort' => 'title', 'order' => 'asc']));
        $this->assertSame(200, $listRes->statusCode);
        $listData = json_decode($listRes->body, true);
        $this->assertSame(1, $listData['total']);
        $this->assertSame('Feeling Good', $listData['tracks'][0]['title']);
        $this->assertSame('/api/stream/driveTrackId0001', $listData['tracks'][0]['streamUrl']);

        // Toggle favorite
        $favRes = $app->handleApi(Request::create(
            'POST',
            '/api/tracks/driveTrackId0001/favorite',
            [],
            ['Content-Type' => 'application/json', 'X-CSRF-Token' => $csrf],
            '{}'
        ));
        $this->assertSame(200, $favRes->statusCode);
        $this->assertTrue(json_decode($favRes->body, true)['isFavorite']);

        // Filter favorite=true and favorite=false
        $favOnly = json_decode($app->handleApi(Request::create('GET', '/api/tracks', ['favorite' => 'true']))->body, true);
        $this->assertSame(1, $favOnly['total']);
        $this->assertSame('driveTrackId0001', $favOnly['tracks'][0]['id']);

        $nonFavOnly = json_decode($app->handleApi(Request::create('GET', '/api/tracks', ['favorite' => 'false']))->body, true);
        $this->assertSame(1, $nonFavOnly['total']);
        $this->assertSame('driveTrackId0002', $nonFavOnly['tracks'][0]['id']);

        // Record play twice and test history + sort=recent
        for ($i = 0; $i < 2; $i++) {
            $playRes = $app->handleApi(Request::create(
                'POST',
                '/api/tracks/driveTrackId0001/play',
                [],
                ['Content-Type' => 'application/json', 'X-CSRF-Token' => $csrf],
                '{"durationMs":175000}'
            ));
            $this->assertSame(200, $playRes->statusCode);
        }
        $played = json_decode($playRes->body, true);
        $this->assertSame(2, $played['playCount']);
        $this->assertSame(175000, $played['durationMs']);

        $histDedup = json_decode($app->handleApi(Request::create('GET', '/api/history', ['dedupe' => 'true']))->body, true);
        $this->assertSame(1, count($histDedup['items']));
        $histRaw = json_decode($app->handleApi(Request::create('GET', '/api/history', ['dedupe' => 'false']))->body, true);
        $this->assertSame(2, count($histRaw['items']));

        $recentRes = $app->handleApi(Request::create('GET', '/api/tracks', ['sort' => 'recent', 'order' => 'desc']));
        $this->assertSame(200, $recentRes->statusCode);
        $this->assertSame('driveTrackId0001', json_decode($recentRes->body, true)['tracks'][0]['id']);

        // Playlist CRUD + track membership + position reindexing
        $plCreate = $app->handleApi(Request::create(
            'POST',
            '/api/playlists',
            [],
            ['Content-Type' => 'application/json', 'X-CSRF-Token' => $csrf],
            '{"name":"Late Night Jazz","description":"Classics","coverColor":"#1DB954"}'
        ));
        $this->assertSame(201, $plCreate->statusCode);
        $plId = (string) json_decode($plCreate->body, true)['id'];

        $app->handleApi(Request::create(
            'POST',
            '/api/playlists/' . $plId . '/tracks',
            [],
            ['Content-Type' => 'application/json', 'X-CSRF-Token' => $csrf],
            '{"trackId":"driveTrackId0001"}'
        ));
        $add2 = $app->handleApi(Request::create(
            'POST',
            '/api/playlists/' . $plId . '/tracks',
            [],
            ['Content-Type' => 'application/json', 'X-CSRF-Token' => $csrf],
            '{"trackId":"driveTrackId0002"}'
        ));
        $this->assertSame(201, $add2->statusCode);
        $this->assertSame(2, json_decode($add2->body, true)['trackCount']);

        // Remove first track -> second track reindexed to position 0
        $rem = $app->handleApi(Request::create(
            'DELETE',
            '/api/playlists/' . $plId . '/tracks/driveTrackId0001',
            [],
            ['Content-Type' => 'application/json', 'X-CSRF-Token' => $csrf],
            '{}'
        ));
        $this->assertSame(200, $rem->statusCode);
        $remData = json_decode($rem->body, true);
        $this->assertSame(1, count($remData['tracks']));
        $this->assertSame(0, $remData['tracks'][0]['position']);
        $this->assertSame('driveTrackId0002', $remData['tracks'][0]['track']['id']);

        // Update playlist
        $upd = $app->handleApi(Request::create(
            'PATCH',
            '/api/playlists/' . $plId,
            [],
            ['Content-Type' => 'application/json', 'X-CSRF-Token' => $csrf],
            '{"name":"Jazz Vault"}'
        ));
        $this->assertSame(200, $upd->statusCode);
        $this->assertSame('Jazz Vault', json_decode($upd->body, true)['name']);

        // Stats
        $stats = json_decode($app->handleApi(Request::create('GET', '/api/library/stats'))->body, true);
        $this->assertSame(2, $stats['totalTracks']);
        $this->assertSame(1, $stats['totalFavorites']);
        $this->assertSame(1, $stats['totalPlaylists']);
        $this->assertSame(2, $stats['totalArtists']);

        // Delete playlist
        $del = $app->handleApi(Request::create(
            'DELETE',
            '/api/playlists/' . $plId,
            [],
            ['Content-Type' => 'application/json', 'X-CSRF-Token' => $csrf],
            '{}'
        ));
        $this->assertSame(200, $del->statusCode);
        $this->assertTrue(json_decode($del->body, true)['deleted']);
    }

    private function testStreamValidationAndRangeCapping(): void
    {
        $maxChunk = 2097152; // 2 MiB

        // Large file without Range header -> capped to first 2 MiB window
        $r1 = StreamController::parseAndCapRange(null, 10_000_000, $maxChunk);
        $this->assertTrue($r1['valid']);
        $this->assertSame('bytes=0-2097151', $r1['header']);

        // Small file without Range header -> no Range header needed
        $r2 = StreamController::parseAndCapRange(null, 500_000, $maxChunk);
        $this->assertTrue($r2['valid']);
        $this->assertSame(null, $r2['header']);

        // Open-ended Range on large file -> capped to 2 MiB from start
        $r3 = StreamController::parseAndCapRange('bytes=1000000-', 10_000_000, $maxChunk);
        $this->assertTrue($r3['valid']);
        $this->assertSame('bytes=1000000-3097151', $r3['header']);

        // Invalid / multi-range / out-of-bounds rejected
        $this->assertFalse(StreamController::parseAndCapRange('bytes=0-10,20-30', 1000, $maxChunk)['valid']);
        $this->assertFalse(StreamController::parseAndCapRange('bytes=-500', 1000, $maxChunk)['valid']);
        $this->assertFalse(StreamController::parseAndCapRange('bytes=1000-1200', 1000, $maxChunk)['valid']);
        $this->assertFalse(StreamController::parseAndCapRange('bytes=500-200', 1000, $maxChunk)['valid']);

        // Endpoint checks: invalid ID (400), missing track (404), non-audio MIME (403), invalid range (416)
        $this->resetSession();
        $app = $this->createTestApp();
        $this->setupAndGetCsrf($app);

        $badId = $app->handleApi(Request::create('GET', '/api/stream/short'));
        $this->assertSame(400, $badId->statusCode);

        $missing = $app->handleApi(Request::create('GET', '/api/stream/nonexistentTrackId999'));
        $this->assertSame(404, $missing->statusCode);

        $now = gmdate('Y-m-d\TH:i:s\Z');
        $stmt = $app->pdo()->prepare(
            'INSERT INTO tracks (
                id, name, title, artist, album, mime_type, size_bytes,
                folder_id, folder_path, is_available, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)'
        );
        $stmt->execute(['badMimeTrack0001', 'doc.pdf', 'Doc', 'A', 'B', 'application/pdf', 1024, 'folderId0001', '', $now, $now]);
        $stmt->execute(['goodAudioTrack01', 'song.mp3', 'Song', 'A', 'B', 'audio/mpeg', 1024, 'folderId0001', '', $now, $now]);

        $nonAudio = $app->handleApi(Request::create('GET', '/api/stream/badMimeTrack0001'));
        $this->assertSame(403, $nonAudio->statusCode);
        $this->assertSame('UNSUPPORTED_AUDIO_MIME', json_decode($nonAudio->body, true)['error']['code']);

        $badRange = $app->handleApi(Request::create('GET', '/api/stream/goodAudioTrack01', [], ['Range' => 'bytes=5000-6000']));
        $this->assertSame(416, $badRange->statusCode);
        $this->assertSame('bytes */1024', $badRange->headers['Content-Range'] ?? null);
    }

    private function testSyncMimeNormalizationMetadataAndDriveQueryEscaping(): void
    {
        // Strict Astra MIME rule: explicit non-audio MUST be rejected even with .mp3 extension
        $this->assertSame('audio/mpeg', SyncService::normalizeAudioMime('audio/mpeg', 'track.mp3'));
        $this->assertSame('audio/mpeg', SyncService::normalizeAudioMime('application/octet-stream', 'track.mp3'));
        $this->assertSame('audio/flac', SyncService::normalizeAudioMime('', 'lossless.FLAC'));
        $this->assertSame(null, SyncService::normalizeAudioMime('application/pdf', 'spoofed.mp3'));
        $this->assertSame(null, SyncService::normalizeAudioMime('text/html', 'xss.mp3'));
        $this->assertSame(null, SyncService::normalizeAudioMime('image/png', 'cover.wav'));

        $meta = SyncService::parseTrackMetadata('03 - Daft Punk - Discovery - Harder Better Faster Stronger.mp3', 'Electronic/French');
        $this->assertSame('Daft Punk', $meta['artist']);
        $this->assertSame('Discovery', $meta['album']);
        $this->assertSame('Harder Better Faster Stronger', $meta['title']);
        $this->assertSame(3, $meta['trackNumber']);
        $this->assertSame(null, $meta['discNumber']);

        $metaFolder = SyncService::parseTrackMetadata('01. Intro.flac', 'Pink Floyd/The Wall');
        $this->assertSame('Pink Floyd', $metaFolder['artist']);
        $this->assertSame('The Wall', $metaFolder['album']);
        $this->assertSame('Intro', $metaFolder['title']);
        $this->assertSame(1, $metaFolder['trackNumber']);

        // Track & disc number extraction patterns
        $posDiscTrack = SyncService::extractTrackPosition('2-05 - Cancion.mp3', 'Arbol/Guau!');
        $this->assertSame(2, $posDiscTrack['discNumber']);
        $this->assertSame(5, $posDiscTrack['trackNumber']);

        $posPista = SyncService::extractTrackPosition('Pista 10 - Final.mp3', 'Arbol/Guau!/CD 2');
        $this->assertSame(2, $posPista['discNumber']);
        $this->assertSame(10, $posPista['trackNumber']);

        $posMid = SyncService::extractTrackPosition('Arbol - 02 - El Fantasma.mp3', 'Arbol/Guau!');
        $this->assertSame(2, $posMid['trackNumber']);

        $posYear = SyncService::extractTrackPosition('1984.mp3', 'Van Halen/1984');
        $this->assertSame(null, $posYear['trackNumber']);

        $posHundred = SyncService::extractTrackPosition('100 Anos.mp3', 'Artist/Album');
        $this->assertSame(null, $posHundred['trackNumber']);

        // Drive q escaping
        $this->assertSame("O\\'Brien\\\\Music", DriveService::escapeDriveQueryValue("O'Brien\\Music"));
    }

    private function testProductionHttpsConfigAndSecurityHeaders(): void
    {
        $storageDir = $this->createTempStorageDir();
        $publicDir = dirname(__DIR__) . '/public';

        // Production MUST reject http:// APP_URL and URLs containing userinfo/query/fragment
        putenv('APP_ENV=production');
        putenv('APP_URL=http://music.example.com');
        putenv('GOOGLE_REDIRECT_URI=');
        try {
            $this->assertThrows(RuntimeException::class, static function () use ($storageDir, $publicDir): void {
                Config::fromEnvironment($storageDir, $publicDir);
            }, 'Production rejects non-HTTPS APP_URL');

            foreach ([
                'https://user:pass@music.example.com',
                'https://music.example.com?foo=bar',
                'https://music.example.com#frag',
            ] as $badUrl) {
                putenv('APP_URL=' . $badUrl);
                $this->assertThrows(RuntimeException::class, static function () use ($storageDir, $publicDir): void {
                    Config::fromEnvironment($storageDir, $publicDir);
                }, 'Rejects URL with userinfo/query/fragment: ' . $badUrl);
            }

            // Production accepts clean https:// APP_URL
            putenv('APP_URL=https://music.example.com');
            $prodCfg = Config::fromEnvironment($storageDir, $publicDir);
            $this->assertTrue($prodCfg->isProduction());
            $this->assertSame('https://music.example.com/api/auth/callback', $prodCfg->googleRedirectUri);
            $this->assertSame('music.example.com', $prodCfg->getAppHostPort());

            // Request::fromGlobals treats https:// APP_URL as HTTPS even behind TLS-terminating proxy
            $prevServer = $_SERVER;
            $_SERVER = ['REQUEST_METHOD' => 'GET', 'REQUEST_URI' => '/api/health', 'REMOTE_ADDR' => '127.0.0.1'];
            try {
                $proxiedReq = Request::fromGlobals($prodCfg);
                $this->assertTrue($proxiedReq->isHttps, 'https:// APP_URL forces isHttps=true');
            } finally {
                $_SERVER = $prevServer;
            }
        } finally {
            putenv('APP_ENV');
            putenv('APP_URL');
            putenv('GOOGLE_REDIRECT_URI');
        }

        // Host header pinning + Origin pinning against APP_URL
        $this->resetSession();
        $prodApp = $this->createTestApp('production', 'https://music.example.com');
        $badHost = $prodApp->handleApi(Request::create('GET', '/api/health', [], ['Host' => 'evil.example']));
        $this->assertSame(400, $badHost->statusCode);
        $this->assertSame('INVALID_HOST', json_decode($badHost->body, true)['error']['code']);

        $goodHost = $prodApp->handleApi(Request::create('GET', '/api/health', [], ['Host' => 'music.example.com'], '', '127.0.0.1', true));
        $this->assertSame(200, $goodHost->statusCode);

        // Origin matching serverOrigin but NOT pinned APP_URL MUST be rejected with 403
        $spoofedOrigin = $prodApp->handleApi(Request::create(
            'POST',
            '/api/owner/setup',
            [],
            [
                'Host' => 'music.example.com',
                'Content-Type' => 'application/json',
                'Origin' => 'http://127.0.0.1:8080',
            ],
            '{"username":"owner","password":"StrongPassword!2026"}',
            '127.0.0.1',
            true,
            'http://127.0.0.1:8080'
        ));
        $this->assertSame(403, $spoofedOrigin->statusCode);

        // Dev mode allows loopback Host equivalent (localhost:8080 <-> 127.0.0.1:8080)
        $this->resetSession();
        $devApp = $this->createTestApp('development', 'http://127.0.0.1:8080');
        $devLocalhost = $devApp->handleApi(Request::create('GET', '/api/health', [], ['Host' => 'localhost:8080']));
        $this->assertSame(200, $devLocalhost->statusCode);
        $this->assertTrue(in_array('http://localhost:8080', $devApp->config->devCorsOrigins, true));
        $this->assertTrue(in_array('http://127.0.0.1:8080', $devApp->config->devCorsOrigins, true));

        // Security headers (including P0 Cloudflare edge + COOP + expanded Permissions-Policy + PWA CSP)
        $httpsHeaders = Response::securityHeaders(true, true);
        $this->assertSame('nosniff', $httpsHeaders['X-Content-Type-Options']);
        $this->assertSame('DENY', $httpsHeaders['X-Frame-Options']);
        $this->assertSame('no-referrer', $httpsHeaders['Referrer-Policy']);
        $this->assertSame('camera=(), microphone=(), geolocation=(), payment=(), usb=()', $httpsHeaders['Permissions-Policy']);
        $this->assertSame('same-origin', $httpsHeaders['Cross-Origin-Resource-Policy']);
        $this->assertSame('same-origin', $httpsHeaders['Cross-Origin-Opener-Policy']);
        $this->assertSame('no-store', $httpsHeaders['Cache-Control']);
        $this->assertSame('no-store', $httpsHeaders['CDN-Cache-Control']);
        $this->assertSame('no-store', $httpsHeaders['Cloudflare-CDN-Cache-Control']);
        $this->assertSame('Cookie', $httpsHeaders['Vary']);
        $this->assertTrue(isset($httpsHeaders['Strict-Transport-Security']));
        $this->assertContains("frame-ancestors 'none'", $httpsHeaders['Content-Security-Policy']);

        $httpHeaders = Response::securityHeaders(false, false);
        $this->assertFalse(isset($httpHeaders['Strict-Transport-Security']), 'HSTS only on HTTPS');
        $this->assertContains("manifest-src 'self'", $httpHeaders['Content-Security-Policy']);
        $this->assertContains("worker-src 'self'", $httpHeaders['Content-Security-Policy']);
    }

    private function testTrustedProxyCidrAndRightmostXForwardedFor(): void
    {
        $storageDir = $this->createTempStorageDir();
        $publicDir = dirname(__DIR__) . '/public';

        $prevEnv = getenv('APP_ENV');
        $prevUrl = getenv('APP_URL');
        $prevProxy = getenv('TRUSTED_PROXY_IPS');

        putenv('APP_ENV=production');
        putenv('APP_URL=https://music.example.com');
        putenv('TRUSTED_PROXY_IPS=172.18.0.0/16,10.0.0.1,fd00::/8,::1,invalid/99,256.0.0.1/24');

        try {
            $cfg = Config::fromEnvironment($storageDir, $publicDir);

            // CIDR & exact IPv4/IPv6 matching (invalid entries ignored)
            $this->assertTrue($cfg->isTrustedProxyIp('172.18.0.5'));
            $this->assertTrue($cfg->isTrustedProxyIp('172.18.255.254'));
            $this->assertFalse($cfg->isTrustedProxyIp('172.19.0.1'));
            $this->assertTrue($cfg->isTrustedProxyIp('10.0.0.1'));
            $this->assertFalse($cfg->isTrustedProxyIp('10.0.0.2'));
            $this->assertTrue($cfg->isTrustedProxyIp('fd12:3456::1'));
            $this->assertFalse($cfg->isTrustedProxyIp('2001:db8::1'));
            $this->assertTrue($cfg->isTrustedProxyIp('0:0:0:0:0:0:0:1'));

            $prevServer = $_SERVER;
            try {
                // 1. Spoofed leftmost IP with trusted proxy -> picks rightmost non-proxy IP (198.51.100.7)
                $_SERVER = [
                    'REQUEST_METHOD' => 'GET',
                    'REQUEST_URI' => '/api/health',
                    'REMOTE_ADDR' => '172.18.0.2',
                    'HTTP_X_FORWARDED_FOR' => '1.2.3.4, 198.51.100.7',
                ];
                $r1 = Request::fromGlobals($cfg);
                $this->assertSame('198.51.100.7', $r1->clientIp, 'Spoofed leftmost XFF ignored');

                // 2. Multiple trusted hops in XFF -> skips trusted 172.18.0.5 and picks 198.51.100.7
                $_SERVER = [
                    'REQUEST_METHOD' => 'GET',
                    'REQUEST_URI' => '/api/health',
                    'REMOTE_ADDR' => '10.0.0.1',
                    'HTTP_X_FORWARDED_FOR' => '1.2.3.4, 198.51.100.7, 172.18.0.5',
                ];
                $r2 = Request::fromGlobals($cfg);
                $this->assertSame('198.51.100.7', $r2->clientIp, 'Multi-hop trusted proxy skipped');

                // 3. Untrusted REMOTE_ADDR ignores X-Forwarded-For completely
                $_SERVER = [
                    'REQUEST_METHOD' => 'GET',
                    'REQUEST_URI' => '/api/health',
                    'REMOTE_ADDR' => '203.0.113.42',
                    'HTTP_X_FORWARDED_FOR' => '1.2.3.4, 198.51.100.7',
                ];
                $r3 = Request::fromGlobals($cfg);
                $this->assertSame('203.0.113.42', $r3->clientIp, 'Untrusted REMOTE_ADDR ignores XFF');

                // 4. IPv6 client behind trusted IPv6 proxy CIDR
                $_SERVER = [
                    'REQUEST_METHOD' => 'GET',
                    'REQUEST_URI' => '/api/health',
                    'REMOTE_ADDR' => 'fd00::10',
                    'HTTP_X_FORWARDED_FOR' => '2001:db8::99, fd00::20',
                ];
                $r4 = Request::fromGlobals($cfg);
                $this->assertSame('2001:db8::99', $r4->clientIp, 'IPv6 CIDR proxy skipped for client IPv6');
            } finally {
                $_SERVER = $prevServer;
            }
        } finally {
            putenv($prevEnv === false ? 'APP_ENV' : 'APP_ENV=' . $prevEnv);
            putenv($prevUrl === false ? 'APP_URL' : 'APP_URL=' . $prevUrl);
            putenv($prevProxy === false ? 'TRUSTED_PROXY_IPS' : 'TRUSTED_PROXY_IPS=' . $prevProxy);
        }
    }

    private function testOwnerPasswordRevokeAndSecurityLogEndpoints(): void
    {
        $this->resetSession();
        $app = $this->createTestApp();

        // Unauthenticated requests to new P0 endpoints MUST fail closed with 401
        $unauthLog = $app->handleApi(Request::create('GET', '/api/owner/security-log'));
        $this->assertSame(401, $unauthLog->statusCode);

        $unauthPw = $app->handleApi(Request::create(
            'POST',
            '/api/owner/password',
            [],
            ['Content-Type' => 'application/json'],
            '{"currentPassword":"x","newPassword":"LongEnoughPassword!2026"}'
        ));
        $this->assertSame(401, $unauthPw->statusCode);

        $csrf = $this->setupAndGetCsrf($app);

        // POST /api/owner/password requires X-CSRF-Token
        $noCsrfPw = $app->handleApi(Request::create(
            'POST',
            '/api/owner/password',
            [],
            ['Content-Type' => 'application/json'],
            '{"currentPassword":"StrongPassword!2026","newPassword":"NewPassword!2026"}'
        ));
        $this->assertSame(403, $noCsrfPw->statusCode);

        // Wrong current password -> 401
        $wrongPw = $app->handleApi(Request::create(
            'POST',
            '/api/owner/password',
            [],
            ['Content-Type' => 'application/json', 'X-CSRF-Token' => $csrf, 'User-Agent' => 'TestBrowser/1.0'],
            '{"currentPassword":"WrongPassword!2026","newPassword":"NewPassword!2026"}'
        ));
        $this->assertSame(401, $wrongPw->statusCode);

        // Weak new password -> 400 WEAK_PASSWORD
        $weakPw = $app->handleApi(Request::create(
            'POST',
            '/api/owner/password',
            [],
            ['Content-Type' => 'application/json', 'X-CSRF-Token' => $csrf],
            '{"currentPassword":"StrongPassword!2026","newPassword":"short"}'
        ));
        $this->assertSame(400, $weakPw->statusCode);
        $this->assertSame('WEAK_PASSWORD', json_decode($weakPw->body, true)['error']['code']);

        // Valid password change -> 200 + rotated CSRF + bumped session version
        $okPw = $app->handleApi(Request::create(
            'POST',
            '/api/owner/password',
            [],
            ['Content-Type' => 'application/json', 'X-CSRF-Token' => $csrf, 'User-Agent' => 'TestBrowser/1.0'],
            '{"currentPassword":"StrongPassword!2026","newPassword":"UpdatedSecretPass!2026"}'
        ));
        $this->assertSame(200, $okPw->statusCode);
        $okPwData = json_decode($okPw->body, true);
        $newCsrf = (string) $okPwData['csrfToken'];
        $this->assertNotSame($csrf, $newCsrf);
        $this->assertSame(2, $app->ownerAuth->getSessionVersion());

        // POST /api/owner/sessions/revoke with keepCurrent: true
        $revKeep = $app->handleApi(Request::create(
            'POST',
            '/api/owner/sessions/revoke',
            [],
            ['Content-Type' => 'application/json', 'X-CSRF-Token' => $newCsrf],
            '{"keepCurrent":true}'
        ));
        $this->assertSame(200, $revKeep->statusCode);
        $revKeepData = json_decode($revKeep->body, true);
        $this->assertTrue($revKeepData['authenticated']);
        $csrf3 = (string) $revKeepData['csrfToken'];
        $this->assertNotSame($newCsrf, $csrf3);

        // GET /api/owner/security-log returns recorded events (newest first)
        $logRes = $app->handleApi(Request::create('GET', '/api/owner/security-log', ['limit' => '10']));
        $this->assertSame(200, $logRes->statusCode);
        $events = json_decode($logRes->body, true)['events'];
        $eventTypes = array_column($events, 'eventType');
        $this->assertTrue(in_array('owner_setup', $eventTypes, true));
        $this->assertTrue(in_array('password_change_failed', $eventTypes, true));
        $this->assertTrue(in_array('password_changed', $eventTypes, true));
        $this->assertSame('sessions_revoked', $eventTypes[0]);

        // POST /api/owner/sessions/revoke with keepCurrent: false logs out caller
        $revAll = $app->handleApi(Request::create(
            'POST',
            '/api/owner/sessions/revoke',
            [],
            ['Content-Type' => 'application/json', 'X-CSRF-Token' => $csrf3],
            '{"keepCurrent":false}'
        ));
        $this->assertSame(200, $revAll->statusCode);
        $this->assertSame(['ok' => true], json_decode($revAll->body, true));

        $afterRevoke = $app->handleApi(Request::create('GET', '/api/owner/security-log'));
        $this->assertSame(401, $afterRevoke->statusCode);
    }

    private function testCloudflareEdgeHeadersCfConnectingIpAndOriginLock(): void
    {
        $storageDir = $this->createTempStorageDir();
        $publicDir = dirname(__DIR__) . '/public';

        $prevEnv = getenv('APP_ENV');
        $prevUrl = getenv('APP_URL');
        $prevProxy = getenv('TRUSTED_PROXY_IPS');
        $prevTrustCf = getenv('TRUST_CF_CONNECTING_IP');
        $prevOriginSecret = getenv('ORIGIN_PROXY_SECRET');
        $prevOriginHeader = getenv('ORIGIN_PROXY_HEADER');

        putenv('APP_ENV=production');
        putenv('APP_URL=https://music.example.com');
        putenv('TRUSTED_PROXY_IPS=173.245.48.0/20,172.18.0.0/16');
        putenv('TRUST_CF_CONNECTING_IP=');
        putenv('ORIGIN_PROXY_SECRET=super-secret-edge-token-999');
        putenv('ORIGIN_PROXY_HEADER=X-Origin-Verify');

        try {
            $cfgNoCf = Config::fromEnvironment($storageDir, $publicDir);
            $this->assertFalse($cfgNoCf->trustCfConnectingIp, 'TRUST_CF_CONNECTING_IP defaults to false');

            $prevServer = $_SERVER;
            try {
                // Default TRUST_CF_CONNECTING_IP=false (e.g. Traefik/Nginx): spoofed CF-Connecting-IP ignored; rightmost non-proxy XFF wins
                $_SERVER = [
                    'REQUEST_METHOD' => 'GET',
                    'REQUEST_URI' => '/api/health',
                    'REMOTE_ADDR' => '172.18.0.10',
                    'HTTP_CF_CONNECTING_IP' => '203.0.113.88',
                    'HTTP_X_FORWARDED_FOR' => '1.2.3.4, 198.51.100.7',
                ];
                $rNoCf = Request::fromGlobals($cfgNoCf);
                $this->assertSame('198.51.100.7', $rNoCf->clientIp, 'Spoofed CF-Connecting-IP ignored when TRUST_CF_CONNECTING_IP=false');
            } finally {
                $_SERVER = $prevServer;
            }

            putenv('TRUST_CF_CONNECTING_IP=true');
            $cfg = Config::fromEnvironment($storageDir, $publicDir);
            $this->assertTrue($cfg->trustCfConnectingIp, 'TRUST_CF_CONNECTING_IP=true enabled');
            $app = new \BlackMusic\App($cfg);

            $prevServer = $_SERVER;
            try {
                // CF-Connecting-IP takes precedence over X-Forwarded-For when REMOTE_ADDR is trusted AND TRUST_CF_CONNECTING_IP=true
                $_SERVER = [
                    'REQUEST_METHOD' => 'GET',
                    'REQUEST_URI' => '/api/health',
                    'REMOTE_ADDR' => '173.245.48.10',
                    'HTTP_CF_CONNECTING_IP' => '203.0.113.88',
                    'HTTP_X_FORWARDED_FOR' => '1.2.3.4, 198.51.100.7',
                ];
                $rCf = Request::fromGlobals($cfg);
                $this->assertSame('203.0.113.88', $rCf->clientIp, 'CF-Connecting-IP preferred behind trusted Cloudflare proxy');

                // CF-Connecting-IP ignored when REMOTE_ADDR is NOT a trusted proxy
                $_SERVER = [
                    'REQUEST_METHOD' => 'GET',
                    'REQUEST_URI' => '/api/health',
                    'REMOTE_ADDR' => '198.51.100.55',
                    'HTTP_CF_CONNECTING_IP' => '203.0.113.88',
                    'HTTP_X_FORWARDED_FOR' => '1.2.3.4',
                ];
                $rUntrusted = Request::fromGlobals($cfg);
                $this->assertSame('198.51.100.55', $rUntrusted->clientIp, 'Untrusted REMOTE_ADDR ignores CF-Connecting-IP');
            } finally {
                $_SERVER = $prevServer;
            }

            // Origin Lock blocks API & SPA without matching secret header
            $blockedApi = $app->handleApi(Request::create(
                'GET',
                '/api/health',
                [],
                ['Host' => 'music.example.com'],
                '',
                '173.245.48.10',
                true
            ));
            $this->assertSame(403, $blockedApi->statusCode);
            $this->assertSame('ORIGIN_VERIFICATION_FAILED', json_decode($blockedApi->body, true)['error']['code']);

            $blockedSpa = $app->handleSpa(Request::create(
                'GET',
                '/',
                [],
                ['Host' => 'music.example.com', 'X-Origin-Verify' => 'wrong-secret'],
                '',
                '173.245.48.10',
                true
            ));
            $this->assertSame(403, $blockedSpa->statusCode);

            // Matching Origin Lock header allows API & SPA
            $allowedApi = $app->handleApi(Request::create(
                'GET',
                '/api/health',
                [],
                ['Host' => 'music.example.com', 'X-Origin-Verify' => 'super-secret-edge-token-999'],
                '',
                '173.245.48.10',
                true
            ));
            $this->assertSame(200, $allowedApi->statusCode);

            $allowedSpa = $app->handleSpa(Request::create(
                'GET',
                '/',
                [],
                ['Host' => 'music.example.com', 'X-Origin-Verify' => 'super-secret-edge-token-999'],
                '',
                '173.245.48.10',
                true
            ));
            $this->assertSame(200, $allowedSpa->statusCode);
        } finally {
            putenv($prevEnv === false ? 'APP_ENV' : 'APP_ENV=' . $prevEnv);
            putenv($prevUrl === false ? 'APP_URL' : 'APP_URL=' . $prevUrl);
            putenv($prevProxy === false ? 'TRUSTED_PROXY_IPS' : 'TRUSTED_PROXY_IPS=' . $prevProxy);
            putenv($prevTrustCf === false ? 'TRUST_CF_CONNECTING_IP' : 'TRUST_CF_CONNECTING_IP=' . $prevTrustCf);
            putenv($prevOriginSecret === false ? 'ORIGIN_PROXY_SECRET' : 'ORIGIN_PROXY_SECRET=' . $prevOriginSecret);
            putenv($prevOriginHeader === false ? 'ORIGIN_PROXY_HEADER' : 'ORIGIN_PROXY_HEADER=' . $prevOriginHeader);
        }
    }

    private function testSyncIncrementalDiffSkip(): void
    {
        $this->resetSession();
        $app = $this->createTestApp();

        $driveFile = [
            'id' => 'syncDiffTrack0001',
            'name' => '01 - Artist - Track One.mp3',
            'mimeType' => 'audio/mpeg',
            'size' => '4096000',
            'md5Checksum' => 'abc123def456',
            'modifiedTime' => '2026-12-01T10:00:00Z',
        ];

        $r1 = $app->sync->upsertDiscoveredFile($driveFile, 'folderId00001', 'Rock/Album');
        $this->assertSame('added', $r1, 'First sync inserts track');

        // Force an older updated_at to verify unchanged sync skips UPDATE completely
        $app->pdo()->prepare('UPDATE tracks SET updated_at = ? WHERE id = ?')
            ->execute(['2020-01-01T00:00:00Z', 'syncDiffTrack0001']);

        $r2 = $app->sync->upsertDiscoveredFile($driveFile, 'folderId00001', 'Rock/Album');
        $this->assertSame('unchanged', $r2, 'Identical Drive metadata skips UPDATE');

        $updatedAtAfterSkip = (string) $app->pdo()->query("SELECT updated_at FROM tracks WHERE id = 'syncDiffTrack0001'")->fetchColumn();
        $this->assertSame('2020-01-01T00:00:00Z', $updatedAtAfterSkip, 'updated_at untouched when skipped');

        // Changing modifiedTime triggers an actual UPDATE
        $driveFile['modifiedTime'] = '2026-12-02T12:00:00Z';
        $r3 = $app->sync->upsertDiscoveredFile($driveFile, 'folderId00001', 'Rock/Album');
        $this->assertSame('updated', $r3, 'Modified Drive metadata triggers UPDATE');

        // Soft-deleted track reappearing triggers UPDATE and restores is_available = 1
        $app->pdo()->prepare('UPDATE tracks SET is_available = 0 WHERE id = ?')->execute(['syncDiffTrack0001']);
        $r4 = $app->sync->upsertDiscoveredFile($driveFile, 'folderId00001', 'Rock/Album');
        $this->assertSame('updated', $r4, 'Restoring soft-deleted track triggers UPDATE');
        $avail = (int) $app->pdo()->query("SELECT is_available FROM tracks WHERE id = 'syncDiffTrack0001'")->fetchColumn();
        $this->assertSame(1, $avail);
    }

    private function testArtworkExtractorFormatsAndSecurity(): void
    {
        $fakeJpeg = "\xFF\xD8\xFF\xE0\x00\x10JFIF" . str_repeat("\xAB", 140) . "\xFF\xD9";
        $fakePng = "\x89PNG\r\n\x1A\n\x00\x00\x00\x0DIHDR" . str_repeat("\xCD", 140);
        $fakeWebp = 'RIFF' . pack('V', 140) . 'WEBP' . str_repeat("\xEF", 136);
        $evilSvg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script>' . str_repeat(' ', 120) . '</svg>';

        $this->assertSame('image/jpeg', ArtworkExtractor::detectImageMime($fakeJpeg));
        $this->assertSame('image/png', ArtworkExtractor::detectImageMime($fakePng));
        $this->assertSame('image/webp', ArtworkExtractor::detectImageMime($fakeWebp));
        $this->assertSame(null, ArtworkExtractor::detectImageMime($evilSvg), 'SVG rejected by magic-byte check');
        $this->assertSame(null, ArtworkExtractor::detectImageMime("\xFF\xD8\xFFshort"), 'Tiny payload rejected');

        // 1a. MP3 ID3v2.3 APIC (Latin-1 description)
        $apicLatin1 = "\x00image/jpeg\x00\x03Front Cover\x00" . $fakeJpeg;
        $mp3Latin1 = self::buildId3v23([['APIC', $apicLatin1]]);
        $res1 = ArtworkExtractor::extractFromBytes($mp3Latin1, 'audio/mpeg');
        $this->assertTrue($res1 !== null);
        $this->assertSame('image/jpeg', $res1['mime']);
        $this->assertSame($fakeJpeg, $res1['bytes']);

        // 1b. MP3 ID3v2.3 APIC (UTF-16 BOM description with 2-byte NUL terminator)
        $utf16Desc = "\xFF\xFE" . "C\x00o\x00v\x00e\x00r\x00\x00\x00";
        $apicUtf16 = "\x01image/png\x00\x03" . $utf16Desc . $fakePng;
        $mp3Utf16 = self::buildId3v23([['APIC', $apicUtf16]]);
        $res2 = ArtworkExtractor::extractFromBytes($mp3Utf16, 'audio/mpeg');
        $this->assertTrue($res2 !== null);
        $this->assertSame('image/png', $res2['mime']);
        $this->assertSame($fakePng, $res2['bytes']);

        // 1c. Multiple APIC frames -> prefers Front Cover (0x03) over Back Cover (0x04)
        $apicBack = "\x00image/jpeg\x00\x04Back\x00" . $fakeJpeg;
        $apicFront = "\x00image/png\x00\x03Front\x00" . $fakePng;
        $mp3Multi = self::buildId3v23([['APIC', $apicBack], ['APIC', $apicFront]]);
        $resMulti = ArtworkExtractor::extractFromBytes($mp3Multi, 'audio/mpeg');
        $this->assertTrue($resMulti !== null);
        $this->assertSame('image/png', $resMulti['mime'], 'Prefers 0x03 Front Cover over 0x04 Back Cover');

        // 1d. Disguised SVG claiming image/jpeg inside APIC MUST be rejected
        $apicEvil = "\x00image/jpeg\x00\x03Evil\x00" . $evilSvg;
        $mp3Evil = self::buildId3v23([['APIC', $apicEvil]]);
        $this->assertSame(null, ArtworkExtractor::extractFromBytes($mp3Evil, 'audio/mpeg'), 'Disguised SVG in APIC rejected');

        // 1e. Truncated ID3v2 APIC frame (cut off before declared frame size) MUST return null (Clia HIGH-1)
        $truncatedMp3 = substr($mp3Latin1, 0, strlen($mp3Latin1) - 10);
        $this->assertSame(null, ArtworkExtractor::extractFromBytes($truncatedMp3, 'audio/mpeg'), 'Truncated ID3v2 APIC frame rejected');

        // 1f. ID3v2.4 with global unsync flag (0x80) only decodes cleanly (Clia LOW-1)
        $unsyncedApic = str_replace("\xFF", "\xFF\x00", $apicLatin1);
        $v24Size = strlen($unsyncedApic);
        $v24Syncsafe = chr(($v24Size >> 21) & 0x7F)
            . chr(($v24Size >> 14) & 0x7F)
            . chr(($v24Size >> 7) & 0x7F)
            . chr($v24Size & 0x7F);
        $v24Frame = 'APIC' . $v24Syncsafe . "\x00\x00" . $unsyncedApic;
        $v24TagLen = strlen($v24Frame);
        $v24TagSyncsafe = chr(($v24TagLen >> 21) & 0x7F)
            . chr(($v24TagLen >> 14) & 0x7F)
            . chr(($v24TagLen >> 7) & 0x7F)
            . chr($v24TagLen & 0x7F);
        $mp3V24GlobalUnsync = "ID3\x04\x00\x80" . $v24TagSyncsafe . $v24Frame;
        $resV24 = ArtworkExtractor::extractFromBytes($mp3V24GlobalUnsync, 'audio/mpeg');
        $this->assertTrue($resV24 !== null, 'ID3v2.4 global unsync decoded');
        $this->assertSame('image/jpeg', $resV24['mime']);
        $this->assertSame($fakeJpeg, $resV24['bytes']);

        // 2. MP4 / M4A: ftyp + moov -> udta -> meta (4B flags) -> ilst -> covr -> data (8B header)
        $dataBox = self::mp4Box('data', "\x00\x00\x00\x0D\x00\x00\x00\x00" . $fakeJpeg);
        $covrBox = self::mp4Box('covr', $dataBox);
        $ilstBox = self::mp4Box('ilst', $covrBox);
        $metaBox = self::mp4Box('meta', "\x00\x00\x00\x00" . $ilstBox);
        $udtaBox = self::mp4Box('udta', $metaBox);
        $moovBox = self::mp4Box('moov', $udtaBox);
        $ftypBox = self::mp4Box('ftyp', "M4A \x00\x00\x00\x00M4A mp42isom");
        $m4aBytes = $ftypBox . $moovBox;

        $resM4a = ArtworkExtractor::extractFromBytes($m4aBytes, 'audio/mp4');
        $this->assertTrue($resM4a !== null);
        $this->assertSame('image/jpeg', $resM4a['mime']);
        $this->assertSame($fakeJpeg, $resM4a['bytes']);

        // 2b. Truncated MP4 covr/data atom MUST return null (Clia HIGH-1)
        $truncatedM4a = substr($m4aBytes, 0, strlen($m4aBytes) - 10);
        $this->assertSame(null, ArtworkExtractor::extractFromBytes($truncatedM4a, 'audio/mp4'), 'Truncated MP4 data atom rejected');

        // 3. FLAC: fLaC + STREAMINFO (type 0) + METADATA_BLOCK_PICTURE (type 6, last=true)
        $streamInfoPayload = str_repeat("\x00", 34);
        $streamInfoHeader = chr(0) . substr(pack('N', strlen($streamInfoPayload)), 1, 3);
        $mimeStr = 'image/png';
        $descStr = 'Cover';
        $picBlockPayload = pack('N', 3)
            . pack('N', strlen($mimeStr)) . $mimeStr
            . pack('N', strlen($descStr)) . $descStr
            . pack('NNNN', 500, 500, 24, 0)
            . pack('N', strlen($fakePng)) . $fakePng;
        $picHeader = chr(0x80 | 6) . substr(pack('N', strlen($picBlockPayload)), 1, 3);
        $flacBytes = 'fLaC' . $streamInfoHeader . $streamInfoPayload . $picHeader . $picBlockPayload;

        $resFlac = ArtworkExtractor::extractFromBytes($flacBytes, 'audio/flac');
        $this->assertTrue($resFlac !== null);
        $this->assertSame('image/png', $resFlac['mime']);
        $this->assertSame($fakePng, $resFlac['bytes']);
    }

    private function testSyncFolderCoverDetectionInheritanceAndArtworkEndpoints(): void
    {
        $this->resetSession();
        $app = $this->createTestApp();

        // SVG and oversized (>5 MiB) images MUST be ignored by selectFolderCoverId
        $rejectedCover = SyncService::selectFolderCoverId([
            ['id' => 'svgCoverFile0001', 'name' => 'cover.svg', 'mimeType' => 'image/svg+xml', 'size' => '2048'],
            ['id' => 'hugeCoverFile001', 'name' => 'cover.jpg', 'mimeType' => 'image/jpeg', 'size' => '9000000'],
        ], true);
        $this->assertSame(null, $rejectedCover, 'SVG and >5 MiB covers ignored');

        // Simulate a 2-level Drive folder tree: Album (has cover.jpg + track01.mp3) -> CD1 (has track02.mp3, inherits cover.jpg)
        $tree = [
            'albumFolder00001' => [
                ['id' => 'svgIgnored000001', 'name' => 'cover.svg', 'mimeType' => 'image/svg+xml', 'size' => '1500'],
                ['id' => 'otherPhoto000001', 'name' => 'band_photo.png', 'mimeType' => 'image/png', 'size' => '45000'],
                ['id' => 'coverImgFile0001', 'name' => 'Cover.jpg', 'mimeType' => 'image/jpeg', 'size' => '65000'],
                ['id' => 'audioTrack000001', 'name' => '01 - Intro.mp3', 'mimeType' => 'audio/mpeg', 'size' => '3500000'],
                ['id' => 'cd1SubFolder0001', 'name' => 'CD1', 'mimeType' => DriveService::FOLDER_MIME_TYPE],
            ],
            'cd1SubFolder0001' => [
                ['id' => 'audioTrack000002', 'name' => '02 - Encore.mp3', 'mimeType' => 'audio/mpeg', 'size' => '4200000'],
            ],
        ];

        $syncResult = $app->sync->syncTree(
            static fn (string $fid, ?string $token): array => ['files' => $tree[$fid] ?? [], 'nextPageToken' => null],
            'albumFolder00001',
            'Favorite Album'
        );
        $this->assertSame('completed', $syncResult['status']);
        $this->assertSame(2, $syncResult['tracksAdded']);

        // Unauthenticated requests to artwork endpoints MUST fail closed (401)
        $this->assertSame(401, $app->handleApi(Request::create('GET', '/api/artwork/coverImgFile0001'))->statusCode);
        $this->assertSame(401, $app->handleApi(Request::create('GET', '/api/tracks/audioTrack000001/artwork'))->statusCode);

        $this->setupAndGetCsrf($app);

        // Both root track and inherited CD1 track expose artworkUrl = '/api/artwork/coverImgFile0001'
        $tracksRes = json_decode($app->handleApi(Request::create('GET', '/api/tracks'))->body, true);
        $this->assertSame(2, $tracksRes['total']);
        $byId = [];
        foreach ($tracksRes['tracks'] as $t) {
            $byId[$t['id']] = $t;
        }
        $this->assertSame('/api/artwork/coverImgFile0001', $byId['audioTrack000001']['artworkUrl']);
        $this->assertSame('/api/artwork/coverImgFile0001', $byId['audioTrack000002']['artworkUrl'], 'CD1 subfolder inherits parent cover');

        // Security: invalid ID (400) and unreferenced Drive ID (404 — prevents arbitrary Drive file proxy!)
        $this->assertSame(400, $app->handleApi(Request::create('GET', '/api/artwork/bad'))->statusCode);
        $unreferenced = $app->handleApi(Request::create('GET', '/api/artwork/unreferencedFile01'));
        $this->assertSame(404, $unreferenced->statusCode);
        $this->assertSame('ARTWORK_NOT_FOUND', json_decode($unreferenced->body, true)['error']['code']);

        // Track artwork for unknown track -> 404 TRACK_NOT_FOUND
        $this->assertSame(404, $app->handleApi(Request::create('GET', '/api/tracks/nonexistentTrack999/artwork'))->statusCode);

        // Verify disk-cached folder cover serving + strict Cloudflare/private headers
        $artDir = $app->config->storageDir . '/artwork';
        mkdir($artDir, 0700, true);
        $fakeJpeg = "\xFF\xD8\xFF\xE0\x00\x10JFIF" . str_repeat("\x55", 150) . "\xFF\xD9";
        file_put_contents($artDir . '/folder_coverImgFile0001.bin', $fakeJpeg);

        $artRes = $app->handleApi(Request::create('GET', '/api/artwork/coverImgFile0001'));
        $this->assertSame(200, $artRes->statusCode);
        $this->assertSame('image/jpeg', $artRes->headers['Content-Type']);
        $this->assertSame('nosniff', $artRes->headers['X-Content-Type-Options']);
        $this->assertSame('private, max-age=86400', $artRes->headers['Cache-Control']);
        $this->assertSame('no-store', $artRes->headers['CDN-Cache-Control']);
        $this->assertSame('no-store', $artRes->headers['Cloudflare-CDN-Cache-Control']);
        $this->assertSame('Cookie', $artRes->headers['Vary']);
        $this->assertSame($fakeJpeg, $artRes->body);

        // GET /api/tracks/:id/artwork delegates to folder cover when thumbnail_url is set
        $trackArtRes = $app->handleApi(Request::create('GET', '/api/tracks/audioTrack000002/artwork'));
        $this->assertSame(200, $trackArtRes->statusCode);
        $this->assertSame('image/jpeg', $trackArtRes->headers['Content-Type']);
        $this->assertSame($fakeJpeg, $trackArtRes->body);

        // Track without folder cover honors negative cache marker (0 Drive calls -> 404)
        $now = gmdate('Y-m-d\TH:i:s\Z');
        $app->pdo()->prepare(
            'INSERT INTO tracks (
                id, name, title, artist, album, mime_type, size_bytes,
                folder_id, folder_path, thumbnail_url, is_available, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)'
        )->execute(['noCoverTrack00001', 'plain.mp3', 'Plain', 'Artist', 'Album', 'audio/mpeg', 100000, 'f1', '', $now, $now]);
        file_put_contents($artDir . '/none_noCoverTrack00001.marker', "0\n");

        $negRes = $app->handleApi(Request::create('GET', '/api/tracks/noCoverTrack00001/artwork'));
        $this->assertSame(404, $negRes->statusCode);
        $this->assertSame('ARTWORK_NOT_FOUND', json_decode($negRes->body, true)['error']['code']);
    }

    private function testBatchedSyncAndDriveBatchValidation(): void
    {
        $this->resetSession();
        $app = $this->createTestApp();

        // Validate DriveService::listFoldersChildrenBatch input guards
        $tooMany = [];
        for ($i = 0; $i < 26; $i++) {
            $tooMany[] = sprintf('folderBatchId%04d', $i);
        }
        $batchRejected = false;
        try {
            $app->drive->listFoldersChildrenBatch($tooMany);
        } catch (\BlackMusic\Http\HttpException $e) {
            $batchRejected = ($e->statusCode === 400 && $e->errorCode === 'INVALID_FOLDER_BATCH');
        }
        $this->assertTrue($batchRejected, 'Batch > 25 folders is rejected with 400 INVALID_FOLDER_BATCH');

        $invalidIdRejected = false;
        try {
            $app->drive->listFoldersChildrenBatch(['folderValid00001', "bad'id"]);
        } catch (\BlackMusic\Http\HttpException $e) {
            $invalidIdRejected = ($e->statusCode === 400 && $e->errorCode === 'INVALID_FOLDER_ID');
        }
        $this->assertTrue($invalidIdRejected, 'Invalid folder ID inside batch is rejected with 400');

        // Build 30 album folders under 'root' to verify 30 folders execute in just 2 batch calls (25 + 5)
        $rootChildren = [];
        $childrenByFolder = [];
        for ($i = 1; $i <= 30; $i++) {
            $fid = sprintf('albumFolderId%04d', $i);
            $cid = sprintf('coverImageId%04d', $i);
            $tid = sprintf('trackAudioId%04d', $i);
            $rootChildren[] = [
                'id' => $fid,
                'name' => sprintf('Album %02d', $i),
                'mimeType' => DriveService::FOLDER_MIME_TYPE,
                'parents' => ['actualRootDriveId01'],
            ];
            $childrenByFolder[$fid] = [
                [
                    'id' => $cid,
                    'name' => 'cover.jpg',
                    'mimeType' => 'image/jpeg',
                    'size' => '50000',
                    'parents' => [$fid],
                ],
                [
                    'id' => $tid,
                    'name' => sprintf('01 - Artist %02d - Song %02d.mp3', $i, $i),
                    'mimeType' => 'audio/mpeg',
                    'size' => '3200000',
                    'md5Checksum' => md5('t' . $i),
                    'modifiedTime' => '2026-12-23T00:00:00Z',
                    'parents' => [$fid],
                ],
            ];
        }

        $singleCalls = 0;
        $batchCalls = 0;
        $batchSizes = [];

        $result = $app->sync->syncTree(
            function (string $folderId, ?string $pageToken) use (&$singleCalls, $rootChildren, $childrenByFolder): array {
                $singleCalls++;
                if ($folderId === 'root') {
                    return ['files' => $rootChildren, 'nextPageToken' => null];
                }
                return ['files' => $childrenByFolder[$folderId] ?? [], 'nextPageToken' => null];
            },
            'root',
            'My Drive',
            function (array $folderIds, ?string $pageToken) use (&$batchCalls, &$batchSizes, $childrenByFolder): array {
                $batchCalls++;
                $batchSizes[] = count($folderIds);
                $combined = [];
                foreach ($folderIds as $fid) {
                    foreach ($childrenByFolder[$fid] ?? [] as $item) {
                        $combined[] = $item;
                    }
                }
                return ['files' => $combined, 'nextPageToken' => null];
            }
        );

        $this->assertSame('completed', $result['status']);
        $this->assertSame(31, $result['foldersScanned'], '1 root + 30 album folders scanned');
        $this->assertSame(30, $result['filesFound'], 'All 30 tracks indexed');
        $this->assertSame(30, $result['tracksAdded'], 'All 30 tracks added');
        $this->assertSame(1, $singleCalls, 'Only virtual root executes as a single-folder call');
        $this->assertSame(2, $batchCalls, '30 subfolders execute in just 2 batch calls (25 + 5)');
        $this->assertSame([25, 5], $batchSizes, 'Batch sizes are 25 and 5');

        $t15 = $app->library->getTrackById('trackAudioId0015');
        $this->assertTrue($t15 !== null && $t15['artworkUrl'] === '/api/artwork/coverImageId0015', 'Batched sync preserves per-folder cover art');
        $this->assertSame('Album 15', $t15['folderPath'], 'Batched sync preserves folderPath');
    }

    private function testSyncCancelAndRestart(): void
    {
        $this->resetSession();
        $app = $this->createTestApp();
        $csrf = $this->setupAndGetCsrf($app);

        // Cancel endpoint requires CSRF
        $noCsrf = $app->handleApi(Request::create(
            'POST',
            '/api/drive/sync/cancel',
            [],
            ['Content-Type' => 'application/json'],
            '{}'
        ));
        $this->assertSame(403, $noCsrf->statusCode);

        // Seed an existing track to ensure cancellation skips soft-removal
        $now = gmdate('Y-m-d\TH:i:s\Z');
        $app->pdo()->prepare(
            'INSERT INTO tracks (
                id, name, title, artist, album, mime_type, size_bytes,
                folder_id, folder_path, is_available, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)'
        )->execute(['existingKeepTrack01', 'keep.mp3', 'Keep', 'Artist', 'Album', 'audio/mpeg', 2000000, 'f1', '', $now, $now]);

        // Cancel mid-sync right after the root folder is read (before subfolder batch executes)
        $subCalled = false;
        $cancelRes = $app->sync->syncTree(
            function (string $folderId, ?string $pageToken) use ($app, $csrf, &$subCalled): array {
                if ($folderId === 'rootFolderCancel01') {
                    // Simulate user clicking "Detener" via POST /api/drive/sync/cancel mid-sync
                    $httpRes = $app->handleApi(Request::create(
                        'POST',
                        '/api/drive/sync/cancel',
                        [],
                        ['Content-Type' => 'application/json', 'X-CSRF-Token' => $csrf],
                        '{}'
                    ));
                    $this->assertSame(200, $httpRes->statusCode);
                    return [
                        'files' => [
                            [
                                'id' => 'subFolderNeverScanned1',
                                'name' => 'Album X',
                                'mimeType' => DriveService::FOLDER_MIME_TYPE,
                            ],
                        ],
                        'nextPageToken' => null,
                    ];
                }
                $subCalled = true;
                return ['files' => [], 'nextPageToken' => null];
            },
            'rootFolderCancel01',
            'Music'
        );

        $this->assertSame('cancelled', $cancelRes['status'], 'Sync transitions cleanly to cancelled');
        $this->assertFalse($subCalled, 'Remaining folders are not scanned after cancel');
        $this->assertTrue(
            $app->library->getTrackById('existingKeepTrack01') !== null,
            'Existing indexed tracks are preserved when sync is cancelled'
        );

        // Restarting sync after cancel clears cancel flag and completes normally
        $restartRes = $app->sync->syncTree(
            static fn (string $folderId, ?string $pageToken): array => [
                'files' => [
                    [
                        'id' => 'existingKeepTrack01',
                        'name' => 'keep.mp3',
                        'mimeType' => 'audio/mpeg',
                        'size' => '2000000',
                    ],
                ],
                'nextPageToken' => null,
            ],
            'rootFolderCancel01',
            'Music'
        );
        $this->assertSame('completed', $restartRes['status'], 'Sync restarts and completes cleanly after cancel');
    }

    /**
     * @param list<array{0: string, 1: string}> $frames
     */
    private static function buildId3v23(array $frames): string
    {
        $body = '';
        foreach ($frames as [$id, $payload]) {
            $body .= $id . pack('N', strlen($payload)) . "\x00\x00" . $payload;
        }
        $size = strlen($body);
        $syncsafe = chr(($size >> 21) & 0x7F)
            . chr(($size >> 14) & 0x7F)
            . chr(($size >> 7) & 0x7F)
            . chr($size & 0x7F);
        return "ID3\x03\x00\x00" . $syncsafe . $body;
    }

    private static function mp4Box(string $type, string $payload): string
    {
        return pack('N', 8 + strlen($payload)) . $type . $payload;
    }

    private function setupAndGetCsrf(\BlackMusic\App $app): string
    {
        $res = $app->handleApi(Request::create(
            'POST',
            '/api/owner/setup',
            [],
            ['Content-Type' => 'application/json'],
            '{"username":"owner","password":"StrongPassword!2026"}'
        ));
        $this->assertSame(201, $res->statusCode);
        return (string) json_decode($res->body, true)['csrfToken'];
    }
}
