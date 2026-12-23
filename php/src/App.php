<?php
declare(strict_types=1);

namespace BlackMusic;

use BlackMusic\Controllers\ArtworkController;
use BlackMusic\Controllers\AuthController;
use BlackMusic\Controllers\DriveController;
use BlackMusic\Controllers\HealthController;
use BlackMusic\Controllers\HistoryController;
use BlackMusic\Controllers\OwnerAuthController;
use BlackMusic\Controllers\PlaylistController;
use BlackMusic\Controllers\StreamController;
use BlackMusic\Controllers\TrackController;
use BlackMusic\Db\Database;
use BlackMusic\Http\HttpException;
use BlackMusic\Http\Middleware;
use BlackMusic\Http\Request;
use BlackMusic\Http\Response;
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
use PDO;
use Throwable;

final class App
{
    public readonly Database $database;
    public readonly CryptoService $crypto;
    public readonly SettingsService $settings;
    public readonly RateLimitService $rateLimiter;
    public readonly SecurityLogService $securityLog;
    public readonly OwnerAuthService $ownerAuth;
    public readonly OAuthService $oauth;
    public readonly DriveService $drive;
    public readonly SyncService $sync;
    public readonly LibraryService $library;
    public readonly PlaylistService $playlists;
    private readonly Middleware $middleware;
    private readonly Router $router;

    public function __construct(
        public readonly Config $config,
    ) {
        $this->database = new Database($config);
        $pdo = $this->database->pdo();

        $this->crypto = new CryptoService($config);
        $this->settings = new SettingsService($pdo, $this->crypto);
        $this->rateLimiter = new RateLimitService($pdo);
        $this->securityLog = new SecurityLogService($pdo);
        $this->ownerAuth = new OwnerAuthService($pdo, $config, $this->rateLimiter, $this->settings, $this->securityLog);
        $this->oauth = new OAuthService($pdo, $config, $this->settings, $this->crypto);
        $this->drive = new DriveService($this->oauth, $config);
        $this->sync = new SyncService($pdo, $this->drive, $this->settings, $config);
        $this->library = new LibraryService($pdo, $this->settings);
        $this->playlists = new PlaylistService($pdo);

        $this->middleware = new Middleware($config, $this->ownerAuth);
        $this->router = new Router();

        $this->registerRoutes();
    }

    public function pdo(): PDO
    {
        return $this->database->pdo();
    }

    public function handle(Request $request): void
    {
        $isApi = $request->path === '/api' || str_starts_with($request->path, '/api/');

        if ($isApi) {
            $response = $this->handleApi($request);
            $response->emit($request->isHttps, true);
            return;
        }

        $spaResponse = $this->handleSpa($request);
        $spaResponse->emit($request->isHttps, false);
    }

    public function handleApi(Request $request): Response
    {
        $corsHeaders = $this->middleware->corsHeaders($request);

        try {
            $this->middleware->enforceOriginProxySecret($request);

            if ($request->method === 'OPTIONS') {
                if ($corsHeaders !== []) {
                    return Response::empty(204, $corsHeaders);
                }
                return Response::error(403, 'FORBIDDEN_ORIGIN', 'CORS preflight rejected');
            }

            $this->middleware->enforceApiGuards($request);
            $response = $this->router->dispatch($request);
            return $response->withHeaders($corsHeaders);
        } catch (HttpException $e) {
            return Response::error(
                $e->statusCode,
                $e->errorCode,
                $e->getMessage(),
                array_merge($corsHeaders, $e->headers)
            );
        } catch (Throwable $e) {
            Response::logError('Unhandled API exception', [
                'type' => get_class($e),
                'path' => $request->path,
                'method' => $request->method,
                'message' => $e->getMessage(),
            ], $this->config->errorLogPath);

            return Response::error(
                500,
                'INTERNAL_ERROR',
                'An unexpected internal error occurred',
                $corsHeaders
            );
        } finally {
            // Guarantee session lock is always released at request end
            $this->ownerAuth->releaseSessionLock();
        }
    }

    public function handleSpa(Request $request): Response
    {
        try {
            $this->middleware->enforceOriginProxySecret($request);
        } catch (HttpException $e) {
            return Response::error($e->statusCode, $e->errorCode, $e->getMessage());
        }

        if (!in_array($request->method, ['GET', 'HEAD'], true)) {
            return Response::error(405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
        }

        $indexFile = $this->config->publicDir . '/index.html';
        if (is_file($indexFile) && is_readable($indexFile)) {
            $html = @file_get_contents($indexFile);
            if ($html !== false) {
                return Response::html($html, 200, ['Cache-Control' => 'no-cache']);
            }
        }

        return Response::html(
            '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Black Music</title></head>'
            . '<body style="background:#0a0a0a;color:#e5e5e5;font-family:system-ui,sans-serif;padding:2rem;">'
            . '<h1>Black Music PHP 8.5 Backend</h1>'
            . '<p>Frontend assets are not built yet. Run <code>npm run build:php</code> to bundle the SPA into <code>php/public/</code>.</p>'
            . '</body></html>',
            200,
            ['Cache-Control' => 'no-store']
        );
    }

    private function registerRoutes(): void
    {
        $health = new HealthController();
        $ownerAuth = new OwnerAuthController($this->ownerAuth, $this->securityLog);
        $auth = new AuthController($this->oauth, $this->ownerAuth, $this->securityLog);
        $drive = new DriveController($this->drive, $this->settings, $this->sync, $this->ownerAuth);
        $tracks = new TrackController($this->library);
        $artwork = new ArtworkController($this->pdo(), $this->config, $this->drive, $this->ownerAuth);
        $stream = new StreamController($this->config, $this->library, $this->drive, $this->ownerAuth);
        $playlists = new PlaylistController($this->playlists);
        $history = new HistoryController($this->library);

        // Health (Public)
        $this->router->add('GET', '#^/api/health$#', fn (Request $r, array $p) => $health->check($r));

        // Owner Auth & Security Controls
        $this->router->add('GET', '#^/api/owner/status$#', fn (Request $r, array $p) => $ownerAuth->status($r));
        $this->router->add('POST', '#^/api/owner/setup$#', fn (Request $r, array $p) => $ownerAuth->setup($r));
        $this->router->add('POST', '#^/api/owner/login$#', fn (Request $r, array $p) => $ownerAuth->login($r));
        $this->router->add('POST', '#^/api/owner/logout$#', fn (Request $r, array $p) => $ownerAuth->logout($r));
        $this->router->add('POST', '#^/api/owner/password$#', fn (Request $r, array $p) => $ownerAuth->changePassword($r));
        $this->router->add('POST', '#^/api/owner/sessions/revoke$#', fn (Request $r, array $p) => $ownerAuth->revokeSessions($r));
        $this->router->add('GET', '#^/api/owner/security-log$#', fn (Request $r, array $p) => $ownerAuth->securityLog($r));

        // Google Drive OAuth
        $this->router->add('GET', '#^/api/auth/status$#', fn (Request $r, array $p) => $auth->status($r));
        $this->router->add('POST', '#^/api/auth/config$#', fn (Request $r, array $p) => $auth->saveConfig($r));
        $this->router->add('GET', '#^/api/auth/url$#', fn (Request $r, array $p) => $auth->authUrl($r));
        $this->router->add('GET', '#^/api/auth/callback$#', fn (Request $r, array $p) => $auth->callback($r));
        $this->router->add('POST', '#^/api/auth/logout$#', fn (Request $r, array $p) => $auth->logout($r));

        // Google Drive Folders & Sync
        $this->router->add('GET', '#^/api/drive/folders$#', fn (Request $r, array $p) => $drive->folders($r));
        $this->router->add('POST', '#^/api/drive/folder$#', fn (Request $r, array $p) => $drive->selectFolder($r));
        $this->router->add('POST', '#^/api/drive/sync$#', fn (Request $r, array $p) => $drive->sync($r));
        $this->router->add('POST', '#^/api/drive/sync/cancel$#', fn (Request $r, array $p) => $drive->cancelSync($r));
        $this->router->add('GET', '#^/api/drive/sync/status$#', fn (Request $r, array $p) => $drive->syncStatus($r));

        // Tracks, Artwork & Library Stats
        $this->router->add('GET', '#^/api/tracks$#', fn (Request $r, array $p) => $tracks->list($r));
        $this->router->add('GET', '#^/api/tracks/(?P<id>[^/]+)/artwork$#', fn (Request $r, array $p) => $artwork->getTrackArtwork($r, $p));
        $this->router->add('GET', '#^/api/tracks/(?P<id>[^/]+)$#', fn (Request $r, array $p) => $tracks->get($r, $p));
        $this->router->add('POST', '#^/api/tracks/(?P<id>[^/]+)/favorite$#', fn (Request $r, array $p) => $tracks->favorite($r, $p));
        $this->router->add('POST', '#^/api/tracks/(?P<id>[^/]+)/play$#', fn (Request $r, array $p) => $tracks->play($r, $p));
        $this->router->add('GET', '#^/api/artwork/(?P<id>[^/]+)$#', fn (Request $r, array $p) => $artwork->getFolderArtwork($r, $p));
        $this->router->add('GET', '#^/api/library/stats$#', fn (Request $r, array $p) => $tracks->stats($r));

        // Audio Stream Proxy
        $this->router->add('GET', '#^/api/stream/(?P<id>[^/]+)$#', fn (Request $r, array $p) => $stream->stream($r, $p));

        // Playlists
        $this->router->add('GET', '#^/api/playlists$#', fn (Request $r, array $p) => $playlists->list($r));
        $this->router->add('POST', '#^/api/playlists$#', fn (Request $r, array $p) => $playlists->create($r));
        $this->router->add('GET', '#^/api/playlists/(?P<id>[^/]+)$#', fn (Request $r, array $p) => $playlists->get($r, $p));
        $this->router->add('PATCH', '#^/api/playlists/(?P<id>[^/]+)$#', fn (Request $r, array $p) => $playlists->update($r, $p));
        $this->router->add('DELETE', '#^/api/playlists/(?P<id>[^/]+)$#', fn (Request $r, array $p) => $playlists->delete($r, $p));
        $this->router->add('POST', '#^/api/playlists/(?P<id>[^/]+)/tracks$#', fn (Request $r, array $p) => $playlists->addTrack($r, $p));
        $this->router->add('DELETE', '#^/api/playlists/(?P<id>[^/]+)/tracks/(?P<trackId>[^/]+)$#', fn (Request $r, array $p) => $playlists->removeTrack($r, $p));

        // Play History
        $this->router->add('GET', '#^/api/history$#', fn (Request $r, array $p) => $history->list($r));
    }
}
