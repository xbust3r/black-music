<?php
declare(strict_types=1);

namespace BlackMusic\Controllers;

use BlackMusic\Config;
use BlackMusic\Db\Database;
use BlackMusic\Http\HttpException;
use BlackMusic\Http\Request;
use BlackMusic\Http\Response;
use BlackMusic\Services\ArtworkExtractor;
use BlackMusic\Services\DriveService;
use BlackMusic\Services\OwnerAuthService;
use PDO;

final class ArtworkController
{
    private const MAX_FOLDER_COVER_BYTES = 5242880;   // 5 MiB
    private const EMBEDDED_RANGE_BYTES = 524288;      // 512 KiB
    private const NEGATIVE_CACHE_TTL_SECONDS = 604800; // 7 days

    public function __construct(
        private readonly PDO $pdo,
        private readonly Config $config,
        private readonly DriveService $drive,
        private readonly OwnerAuthService $ownerAuth,
    ) {}

    /**
     * GET /api/artwork/:id — Serves a folder cover image referenced by at least one available track.
     *
     * @param array<string, string> $params
     */
    public function getFolderArtwork(Request $request, array $params): Response
    {
        $this->ownerAuth->releaseSessionLock();

        $coverId = $params['id'] ?? '';
        if (!DriveService::isValidDriveId($coverId)) {
            throw new HttpException(400, 'INVALID_ARTWORK_ID', 'Invalid artwork ID format');
        }

        // CRITICAL SECURITY CHECK: Never act as an arbitrary Drive file proxy.
        // Only serve Drive file IDs explicitly referenced by synced available tracks.
        $expectedUrl = '/api/artwork/' . $coverId;
        $stmt = $this->pdo->prepare(
            'SELECT 1 FROM tracks WHERE thumbnail_url = ? AND is_available = 1 LIMIT 1'
        );
        $stmt->execute([$expectedUrl]);
        if ($stmt->fetchColumn() === false) {
            throw new HttpException(404, 'ARTWORK_NOT_FOUND', 'Artwork not found');
        }

        return $this->serveFolderCoverById($coverId);
    }

    /**
     * GET /api/tracks/:id/artwork — Serves folder cover if assigned, otherwise extracts & caches
     * embedded cover art from the first 512 KiB of the audio file.
     *
     * @param array<string, string> $params
     */
    public function getTrackArtwork(Request $request, array $params): Response
    {
        $this->ownerAuth->releaseSessionLock();

        $trackId = $params['id'] ?? '';
        if (!DriveService::isValidDriveId($trackId)) {
            throw new HttpException(400, 'INVALID_TRACK_ID', 'Invalid track ID format');
        }

        $stmt = $this->pdo->prepare(
            'SELECT id, mime_type, thumbnail_url FROM tracks WHERE id = ? AND is_available = 1 LIMIT 1'
        );
        $stmt->execute([$trackId]);
        $track = $stmt->fetch();

        if (!is_array($track)) {
            throw new HttpException(404, 'TRACK_NOT_FOUND', 'Track not found');
        }

        $thumbUrl = isset($track['thumbnail_url']) && is_string($track['thumbnail_url'])
            ? $track['thumbnail_url']
            : '';

        if (str_starts_with($thumbUrl, '/api/artwork/')) {
            $coverId = substr($thumbUrl, strlen('/api/artwork/'));
            if (DriveService::isValidDriveId($coverId)) {
                return $this->serveFolderCoverById($coverId);
            }
        }

        $cacheDir = $this->ensureArtworkCacheDir();
        $posCachePath = $cacheDir . '/emb_' . $trackId . '.bin';
        $negCachePath = $cacheDir . '/none_' . $trackId . '.marker';

        $cached = $this->readCachedImage($posCachePath);
        if ($cached !== null) {
            return $this->imageResponse($cached['bytes'], $cached['mime']);
        }

        if (is_file($negCachePath)) {
            $mtime = @filemtime($negCachePath);
            if ($mtime !== false && (time() - $mtime) < self::NEGATIVE_CACHE_TTL_SECONDS) {
                throw new HttpException(404, 'ARTWORK_NOT_FOUND', 'No embedded artwork found for this track');
            }
        }

        // Fetch only the leading 512 KiB via Range request to inspect ID3v2 / MP4 / FLAC cover art
        $rangeHeader = sprintf('bytes=0-%d', self::EMBEDDED_RANGE_BYTES - 1);
        $res = $this->drive->fetchMediaBytes($trackId, $rangeHeader, self::EMBEDDED_RANGE_BYTES);

        if ($res['status'] === 401) {
            throw new HttpException(401, 'DRIVE_UNAUTHORIZED', 'Google Drive session expired');
        }
        if ($res['status'] !== 200 && $res['status'] !== 206) {
            throw new HttpException(404, 'ARTWORK_NOT_FOUND', 'Unable to fetch audio header for artwork');
        }

        $extracted = ArtworkExtractor::extractFromBytes($res['bytes'], (string) $track['mime_type']);
        if ($extracted === null) {
            $this->atomicWriteFile($negCachePath, "0\n");
            throw new HttpException(404, 'ARTWORK_NOT_FOUND', 'No embedded artwork found for this track');
        }

        $this->atomicWriteFile($posCachePath, $extracted['bytes']);
        if (is_file($negCachePath)) {
            @unlink($negCachePath);
        }

        return $this->imageResponse($extracted['bytes'], $extracted['mime']);
    }

    private function serveFolderCoverById(string $coverId): Response
    {
        $cacheDir = $this->ensureArtworkCacheDir();
        $cachePath = $cacheDir . '/folder_' . $coverId . '.bin';

        $cached = $this->readCachedImage($cachePath);
        if ($cached !== null) {
            return $this->imageResponse($cached['bytes'], $cached['mime']);
        }

        $res = $this->drive->fetchMediaBytes($coverId, null, self::MAX_FOLDER_COVER_BYTES);

        if ($res['exceededMax']) {
            throw new HttpException(403, 'INVALID_ARTWORK_TYPE', 'Artwork file exceeds maximum allowed size');
        }
        if ($res['status'] === 401) {
            throw new HttpException(401, 'DRIVE_UNAUTHORIZED', 'Google Drive session expired');
        }
        if ($res['status'] !== 200 && $res['status'] !== 206) {
            throw new HttpException(404, 'ARTWORK_NOT_FOUND', 'Artwork file not found in Google Drive');
        }

        $verifiedMime = ArtworkExtractor::detectImageMime($res['bytes']);
        if ($verifiedMime === null) {
            throw new HttpException(403, 'INVALID_ARTWORK_TYPE', 'Upstream artwork is not a valid JPEG, PNG, or WebP image');
        }

        $this->atomicWriteFile($cachePath, $res['bytes']);
        return $this->imageResponse($res['bytes'], $verifiedMime);
    }

    private function imageResponse(string $bytes, string $mime): Response
    {
        return new Response(200, [
            'Content-Type' => $mime,
            'Content-Length' => (string) strlen($bytes),
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'private, max-age=86400',
            'CDN-Cache-Control' => 'no-store',
            'Cloudflare-CDN-Cache-Control' => 'no-store',
            'Vary' => 'Cookie',
        ], $bytes);
    }

    private function ensureArtworkCacheDir(): string
    {
        $dir = $this->config->storageDir . '/artwork';
        Database::ensurePrivateDir($dir);
        return $dir;
    }

    /**
     * @return array{bytes: string, mime: string}|null
     */
    private function readCachedImage(string $path): ?array
    {
        if (!is_file($path) || !is_readable($path)) {
            return null;
        }
        $bytes = @file_get_contents($path);
        if (!is_string($bytes)) {
            return null;
        }
        $mime = ArtworkExtractor::detectImageMime($bytes);
        if ($mime === null) {
            @unlink($path);
            return null;
        }
        return ['bytes' => $bytes, 'mime' => $mime];
    }

    private function atomicWriteFile(string $targetPath, string $contents): void
    {
        $dir = dirname($targetPath);
        $tmpPath = @tempnam($dir, 'art_');
        if ($tmpPath === false) {
            return;
        }
        $written = @file_put_contents($tmpPath, $contents);
        if ($written === false) {
            @unlink($tmpPath);
            return;
        }
        @chmod($tmpPath, 0600);
        if (!@rename($tmpPath, $targetPath)) {
            @unlink($tmpPath);
            return;
        }
        @chmod($targetPath, 0600);
    }
}
