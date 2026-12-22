<?php
declare(strict_types=1);

namespace BlackMusic\Controllers;

use BlackMusic\Config;
use BlackMusic\Http\HttpException;
use BlackMusic\Http\Request;
use BlackMusic\Http\Response;
use BlackMusic\Services\DriveService;
use BlackMusic\Services\LibraryService;
use BlackMusic\Services\OwnerAuthService;

final class StreamController
{
    private const RANGE_HEADER_REGEX = '/^\s*bytes=(\d+)-(\d*)\s*$/';
    private const CONTENT_LENGTH_REGEX = '/^\d+$/';
    private const CONTENT_RANGE_REGEX = '/^bytes \d+-\d+\/(\d+|\*)$/';

    public function __construct(
        private readonly Config $config,
        private readonly LibraryService $library,
        private readonly DriveService $drive,
        private readonly OwnerAuthService $ownerAuth,
    ) {}

    /**
     * Parses, validates, and caps an optional Range header to maxChunkBytes for shared-hosting stability.
     *
     * @return array{valid: bool, header: ?string}
     */
    public static function parseAndCapRange(?string $rawRange, int $sizeBytes, int $maxChunkBytes): array
    {
        $maxChunk = max(1, $maxChunkBytes);

        if ($rawRange === null || trim($rawRange) === '') {
            if ($sizeBytes > $maxChunk) {
                return [
                    'valid' => true,
                    'header' => sprintf('bytes=0-%d', $maxChunk - 1),
                ];
            }
            return ['valid' => true, 'header' => null];
        }

        if (preg_match(self::RANGE_HEADER_REGEX, $rawRange, $matches) !== 1) {
            return ['valid' => false, 'header' => null];
        }

        // Guard against integer overflow on absurd byte offsets
        if (strlen($matches[1]) > 18 || ($matches[2] !== '' && strlen($matches[2]) > 18)) {
            return ['valid' => false, 'header' => null];
        }

        $start = (int) $matches[1];
        $hasEnd = $matches[2] !== '';
        $end = $hasEnd ? (int) $matches[2] : null;

        if ($start < 0) {
            return ['valid' => false, 'header' => null];
        }
        if ($end !== null && $end < $start) {
            return ['valid' => false, 'header' => null];
        }

        if ($sizeBytes > 0) {
            if ($start >= $sizeBytes) {
                return ['valid' => false, 'header' => null];
            }
            if ($end !== null && $end >= $sizeBytes) {
                $end = $sizeBytes - 1;
            }
            $requestedEnd = $end ?? ($sizeBytes - 1);
            $cappedEnd = min($requestedEnd, $start + $maxChunk - 1);
            return [
                'valid' => true,
                'header' => sprintf('bytes=%d-%d', $start, $cappedEnd),
            ];
        }

        $cappedEnd = $end !== null
            ? min($end, $start + $maxChunk - 1)
            : ($start + $maxChunk - 1);

        return [
            'valid' => true,
            'header' => sprintf('bytes=%d-%d', $start, $cappedEnd),
        ];
    }

    /**
     * @param array<string, string> $params
     */
    public function stream(Request $request, array $params): Response
    {
        // 1. CRITICAL (T6): Release PHP session file lock FIRST before any DB/network streaming I/O
        $this->ownerAuth->releaseSessionLock();

        $trackId = $params['id'] ?? '';

        // 2. Validate :id regex
        if (!DriveService::isValidDriveId($trackId)) {
            throw new HttpException(400, 'INVALID_TRACK_ID', 'Invalid track ID format');
        }

        // 3. Lookup in local SQLite tracks table (is_available = 1)
        $track = $this->library->getRawAvailableTrack($trackId);
        if ($track === null) {
            throw new HttpException(404, 'TRACK_NOT_FOUND', 'Track not found in local library');
        }

        $storedId = (string) $track['id'];
        if (!DriveService::isValidDriveId($storedId)) {
            throw new HttpException(403, 'FORBIDDEN_TRACK', 'Track ID failed security validation');
        }

        // 4. Enforce strict audio MIME allowlist
        $normalizedMime = strtolower(trim((string) $track['mime_type']));
        if (!DriveService::isAllowedAudioMime($normalizedMime)) {
            throw new HttpException(403, 'UNSUPPORTED_AUDIO_MIME', 'Track MIME type is not an allowlisted audio type');
        }

        // 5. Parse, validate, and 2 MiB-cap Range header
        $sizeBytes = max(0, (int) ($track['size_bytes'] ?? 0));
        $rawRange = $request->header('range');
        $rangeResult = self::parseAndCapRange($rawRange, $sizeBytes, $this->config->streamMaxChunkBytes);

        if (!$rangeResult['valid']) {
            $errHeaders = $sizeBytes > 0 ? ['Content-Range' => 'bytes */' . $sizeBytes] : [];
            return Response::error(
                416,
                'RANGE_NOT_SATISFIABLE',
                'Requested byte range is invalid or out of bounds',
                $errHeaders
            );
        }

        $upstreamRange = $rangeResult['header'];

        // 6. Drain all PHP output buffers & disable zlib buffering for true chunked streaming
        @ini_set('zlib.output_compression', '0');
        while (ob_get_level() > 0) {
            ob_end_clean();
        }

        // 7. Execute hardened cURL streaming with single 401 retry after token refresh
        $attempt = 0;
        while ($attempt < 2) {
            $forceRefresh = $attempt === 1;
            $attempt++;

            $headersSentToClient = false;
            $retryAuth = false;
            $upstreamNonAudio = false;
            $upstreamErrorStatus = 0;

            $result = $this->drive->executeAudioStream(
                $storedId,
                $upstreamRange,
                $forceRefresh,
                function (int $status, array $upstreamHeaders) use (
                    &$headersSentToClient,
                    &$retryAuth,
                    &$upstreamNonAudio,
                    &$upstreamErrorStatus,
                    $attempt,
                    $normalizedMime,
                    $request
                ): bool {
                    if ($status === 401 && $attempt === 1) {
                        $retryAuth = true;
                        return false;
                    }

                    if ($status !== 200 && $status !== 206) {
                        $upstreamErrorStatus = $status;
                        return false;
                    }

                    // Defense-in-depth (fail-closed): require upstream Content-Type to be audio/* or application/octet-stream
                    $rawUpstreamType = $upstreamHeaders['content-type'] ?? '';
                    $baseMime = strtolower(trim(explode(';', $rawUpstreamType, 2)[0]));
                    if (
                        $baseMime === '' ||
                        (!str_starts_with($baseMime, 'audio/') && $baseMime !== 'application/octet-stream')
                    ) {
                        $upstreamNonAudio = true;
                        return false;
                    }

                    // Emit safe forced response headers
                    if (!headers_sent()) {
                        if (function_exists('header_remove')) {
                            @header_remove('X-Powered-By');
                        }
                        $responseStatus = $status === 206 ? 206 : 200;
                        http_response_code($responseStatus);

                        foreach (Response::securityHeaders($request->isHttps, true) as $k => $v) {
                            header($k . ': ' . $v, true);
                        }
                        header('Content-Type: ' . $normalizedMime, true);
                        header('X-Content-Type-Options: nosniff', true);
                        header('Accept-Ranges: bytes', true);
                        header('Cache-Control: private, no-store', true);
                        header('CDN-Cache-Control: no-store', true);
                        header('Cloudflare-CDN-Cache-Control: no-store', true);
                        header('Vary: Cookie', true);
                        header('X-Accel-Buffering: no', true);

                        $upLength = $upstreamHeaders['content-length'] ?? '';
                        if ($upLength !== '' && preg_match(self::CONTENT_LENGTH_REGEX, $upLength) === 1) {
                            header('Content-Length: ' . $upLength, true);
                        }

                        $upRange = $upstreamHeaders['content-range'] ?? '';
                        if (
                            $responseStatus === 206 &&
                            $upRange !== '' &&
                            preg_match(self::CONTENT_RANGE_REGEX, $upRange) === 1
                        ) {
                            header('Content-Range: ' . $upRange, true);
                        }
                    }

                    $headersSentToClient = true;
                    return true;
                },
                static function (string $chunk): bool {
                    if (connection_aborted() !== 0) {
                        return false;
                    }
                    echo $chunk;
                    if (function_exists('flush')) {
                        flush();
                    }
                    return connection_aborted() === 0;
                }
            );

            if ($retryAuth) {
                continue;
            }

            if ($headersSentToClient) {
                return Response::streamed($result['status'] === 206 ? 206 : 200);
            }

            if ($upstreamNonAudio) {
                throw new HttpException(403, 'UPSTREAM_NON_AUDIO', 'Upstream file is not audio');
            }

            $finalStatus = $upstreamErrorStatus !== 0 ? $upstreamErrorStatus : $result['status'];
            if ($finalStatus === 401) {
                throw new HttpException(401, 'DRIVE_UNAUTHORIZED', 'Google Drive session expired');
            }
            if ($finalStatus === 403) {
                throw new HttpException(403, 'DRIVE_FORBIDDEN', 'Google Drive denied access to audio file');
            }
            if ($finalStatus === 404) {
                throw new HttpException(404, 'DRIVE_FILE_NOT_FOUND', 'Audio file not found in Google Drive');
            }
            if ($finalStatus === 416) {
                $errHeaders = $sizeBytes > 0 ? ['Content-Range' => 'bytes */' . $sizeBytes] : [];
                return Response::error(
                    416,
                    'RANGE_NOT_SATISFIABLE',
                    'Range not satisfiable by upstream Drive',
                    $errHeaders
                );
            }

            Response::logError('Upstream Drive stream failed', [
                'status' => $finalStatus,
                'curlErrno' => $result['curlErrno'],
            ], $this->config->errorLogPath);
            throw new HttpException(502, 'UPSTREAM_STREAM_ERROR', 'Failed to stream audio from Google Drive');
        }

        throw new HttpException(502, 'UPSTREAM_STREAM_ERROR', 'Failed to stream audio from Google Drive');
    }
}
