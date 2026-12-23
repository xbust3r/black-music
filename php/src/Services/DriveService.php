<?php
declare(strict_types=1);

namespace BlackMusic\Services;

use BlackMusic\Config;
use BlackMusic\Http\HttpException;
use BlackMusic\Http\Response;

final class DriveService
{
    public const DRIVE_ID_REGEX = '/^[a-zA-Z0-9_-]{10,128}$/';
    public const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
    private const GOOGLE_DRIVE_FILES_ENDPOINT = 'https://www.googleapis.com/drive/v3/files';

    public const ALLOWED_AUDIO_MIMES = [
        'audio/mpeg' => true,
        'audio/mp3' => true,
        'audio/mp4' => true,
        'audio/x-m4a' => true,
        'audio/aac' => true,
        'audio/flac' => true,
        'audio/x-flac' => true,
        'audio/ogg' => true,
        'audio/opus' => true,
        'audio/wav' => true,
        'audio/x-wav' => true,
        'audio/webm' => true,
    ];

    public const AUDIO_EXTENSION_TO_MIME = [
        '.mp3' => 'audio/mpeg',
        '.m4a' => 'audio/mp4',
        '.aac' => 'audio/aac',
        '.flac' => 'audio/flac',
        '.ogg' => 'audio/ogg',
        '.opus' => 'audio/opus',
        '.wav' => 'audio/wav',
        '.webm' => 'audio/webm',
    ];

    public const MAX_BATCH_FOLDER_IDS = 25;

    private ?\CurlHandle $jsonCurl = null;

    public function __construct(
        private readonly OAuthService $oauth,
        private readonly Config $config,
    ) {}

    public static function isValidDriveId(string $id): bool
    {
        return preg_match(self::DRIVE_ID_REGEX, $id) === 1;
    }

    public static function isValidFolderId(string $id): bool
    {
        return $id === 'root' || self::isValidDriveId($id);
    }

    public static function isAllowedAudioMime(string $mime): bool
    {
        return isset(self::ALLOWED_AUDIO_MIMES[strtolower(trim($mime))]);
    }

    /**
     * Defense-in-depth escaping for values placed inside single-quoted Google Drive API q clauses.
     */
    public static function escapeDriveQueryValue(string $value): string
    {
        return str_replace(['\\', "'"], ['\\\\', "\\'"], $value);
    }

    /**
     * @return array{folders: list<array{id: string, name: string, parentId: ?string, modifiedTime: ?string}>, nextPageToken: ?string}
     */
    public function listFolders(?string $parentId = null, ?string $q = null, ?string $pageToken = null): array
    {
        $search = $q !== null ? trim($q) : '';
        if (mb_strlen($search, 'UTF-8') > 100) {
            throw new HttpException(400, 'INVALID_QUERY', 'Folder search query must be <= 100 characters');
        }

        $rawParentId = $parentId !== null ? trim($parentId) : '';
        // Global search when q is non-empty and parentId is omitted
        $effectiveParentId = $rawParentId !== '' ? $rawParentId : ($search === '' ? 'root' : null);

        if ($effectiveParentId !== null && !self::isValidFolderId($effectiveParentId)) {
            throw new HttpException(400, 'INVALID_FOLDER_ID', 'Invalid Google Drive folder ID');
        }

        $clauses = [
            "mimeType = '" . self::FOLDER_MIME_TYPE . "'",
            'trashed = false',
        ];

        if ($effectiveParentId !== null) {
            array_unshift($clauses, "'" . self::escapeDriveQueryValue($effectiveParentId) . "' in parents");
        }

        if ($search !== '') {
            $clauses[] = "name contains '" . self::escapeDriveQueryValue($search) . "'";
        }

        $params = [
            'q' => implode(' and ', $clauses),
            'fields' => 'nextPageToken,files(id,name,parents,modifiedTime)',
            'orderBy' => 'name',
            'pageSize' => '100',
            'supportsAllDrives' => 'true',
            'includeItemsFromAllDrives' => 'true',
        ];

        if ($pageToken !== null && $pageToken !== '') {
            if (strlen($pageToken) > 512) {
                throw new HttpException(400, 'INVALID_PAGE_TOKEN', 'Invalid pageToken');
            }
            $params['pageToken'] = $pageToken;
        }

        $url = self::GOOGLE_DRIVE_FILES_ENDPOINT . '?' . http_build_query($params, '', '&', PHP_QUERY_RFC3986);
        $data = $this->fetchDriveJson($url);

        $folders = [];
        $files = isset($data['files']) && is_array($data['files']) ? $data['files'] : [];
        foreach ($files as $f) {
            if (!is_array($f)) {
                continue;
            }
            $id = is_string($f['id'] ?? null) ? $f['id'] : '';
            if (!self::isValidDriveId($id)) {
                continue;
            }
            $parents = isset($f['parents']) && is_array($f['parents']) ? $f['parents'] : [];
            $firstParent = isset($parents[0]) && is_string($parents[0]) ? $parents[0] : $effectiveParentId;

            $folders[] = [
                'id' => $id,
                'name' => is_string($f['name'] ?? null) ? $f['name'] : 'Untitled Folder',
                'parentId' => $firstParent,
                'modifiedTime' => is_string($f['modifiedTime'] ?? null) ? $f['modifiedTime'] : null,
            ];
        }

        return [
            'folders' => $folders,
            'nextPageToken' => is_string($data['nextPageToken'] ?? null) ? $data['nextPageToken'] : null,
        ];
    }

    /**
     * Lists children across up to 25 Google Drive folders in a single batched `or` query
     * (10x–25x fewer HTTP calls for Artist/Album folder trees).
     *
     * @param list<string> $folderIds
     * @return array{files: list<array<string, mixed>>, nextPageToken: ?string}
     */
    public function listFoldersChildrenBatch(array $folderIds, ?string $pageToken = null): array
    {
        if ($folderIds === []) {
            return ['files' => [], 'nextPageToken' => null];
        }
        if (count($folderIds) === 1) {
            return $this->listFolderChildren($folderIds[0], $pageToken);
        }
        if (count($folderIds) > self::MAX_BATCH_FOLDER_IDS) {
            throw new HttpException(400, 'INVALID_FOLDER_BATCH', 'Too many folder IDs in batch');
        }

        $clauses = [];
        foreach ($folderIds as $folderId) {
            if (!self::isValidFolderId($folderId)) {
                throw new HttpException(400, 'INVALID_FOLDER_ID', 'Invalid Google Drive folder ID');
            }
            $clauses[] = "'" . self::escapeDriveQueryValue($folderId) . "' in parents";
        }

        $params = [
            'q' => '(' . implode(' or ', $clauses) . ') and trashed = false',
            'fields' => 'nextPageToken,files(id,name,mimeType,size,modifiedTime,md5Checksum,parents)',
            'pageSize' => '1000',
            'supportsAllDrives' => 'true',
            'includeItemsFromAllDrives' => 'true',
        ];

        if ($pageToken !== null && $pageToken !== '') {
            $params['pageToken'] = $pageToken;
        }

        $url = self::GOOGLE_DRIVE_FILES_ENDPOINT . '?' . http_build_query($params, '', '&', PHP_QUERY_RFC3986);
        $data = $this->fetchDriveJson($url);

        $files = [];
        if (isset($data['files']) && is_array($data['files'])) {
            foreach ($data['files'] as $entry) {
                if (is_array($entry)) {
                    $files[] = $entry;
                }
            }
        }

        return [
            'files' => $files,
            'nextPageToken' => is_string($data['nextPageToken'] ?? null) ? $data['nextPageToken'] : null,
        ];
    }

    /**
     * @return array{files: list<array<string, mixed>>, nextPageToken: ?string}
     */
    public function listFolderChildren(string $folderId, ?string $pageToken = null): array
    {
        if (!self::isValidFolderId($folderId)) {
            throw new HttpException(400, 'INVALID_FOLDER_ID', 'Invalid Google Drive folder ID');
        }

        $escapedId = self::escapeDriveQueryValue($folderId);
        $params = [
            'q' => "'" . $escapedId . "' in parents and trashed = false",
            'fields' => 'nextPageToken,files(id,name,mimeType,size,modifiedTime,md5Checksum,parents)',
            'pageSize' => '1000',
            'supportsAllDrives' => 'true',
            'includeItemsFromAllDrives' => 'true',
        ];

        if ($pageToken !== null && $pageToken !== '') {
            $params['pageToken'] = $pageToken;
        }

        $url = self::GOOGLE_DRIVE_FILES_ENDPOINT . '?' . http_build_query($params, '', '&', PHP_QUERY_RFC3986);
        $data = $this->fetchDriveJson($url);

        $files = [];
        if (isset($data['files']) && is_array($data['files'])) {
            foreach ($data['files'] as $entry) {
                if (is_array($entry)) {
                    $files[] = $entry;
                }
            }
        }

        return [
            'files' => $files,
            'nextPageToken' => is_string($data['nextPageToken'] ?? null) ? $data['nextPageToken'] : null,
        ];
    }

    /**
     * Fetches bounded media bytes from Google Drive (for folder covers or 512 KiB embedded artwork headers).
     * Hardened HTTPS-only cURL with strict byte cap and single 401 refresh retry.
     *
     * @return array{status: int, contentType: string, bytes: string, exceededMax: bool}
     */
    public function fetchMediaBytes(string $fileId, ?string $rangeHeader, int $maxBytes): array
    {
        if (!self::isValidDriveId($fileId)) {
            throw new HttpException(400, 'INVALID_TRACK_ID', 'Invalid Google Drive file ID');
        }

        $safeMax = max(1, $maxBytes);
        $attempt = 0;

        while ($attempt < 2) {
            $forceRefresh = $attempt === 1;
            $attempt++;

            $accessToken = $this->oauth->getValidAccessToken($forceRefresh);
            $upstreamUrl = sprintf(
                'https://www.googleapis.com/drive/v3/files/%s?alt=media&supportsAllDrives=true',
                rawurlencode($fileId)
            );

            $reqHeaders = ['Authorization: Bearer ' . $accessToken];
            if ($rangeHeader !== null && $rangeHeader !== '') {
                $reqHeaders[] = 'Range: ' . $rangeHeader;
            }

            $ch = curl_init($upstreamUrl);
            if ($ch === false) {
                throw new HttpException(502, 'DRIVE_API_ERROR', 'Failed to initialize media client');
            }

            $upstreamStatus = 0;
            $contentType = '';
            $buffer = '';
            $exceededMax = false;

            $curlOpts = [
                CURLOPT_HTTPGET => true,
                CURLOPT_HTTPHEADER => $reqHeaders,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_FOLLOWLOCATION => true,
                CURLOPT_MAXREDIRS => 3,
                CURLOPT_UNRESTRICTED_AUTH => false,
                CURLOPT_CONNECTTIMEOUT => 10,
                CURLOPT_TIMEOUT => 20,
                CURLOPT_HEADERFUNCTION => static function ($curl, string $headerLine) use (&$upstreamStatus, &$contentType): int {
                    $len = strlen($headerLine);
                    $trimmed = trim($headerLine);
                    if ($trimmed === '') {
                        return $len;
                    }
                    if (preg_match('#^HTTP/\d(?:\.\d)?\s+(\d{3})#i', $trimmed, $m) === 1) {
                        $upstreamStatus = (int) $m[1];
                        $contentType = '';
                        return $len;
                    }
                    $colon = strpos($trimmed, ':');
                    if ($colon !== false) {
                        $name = strtolower(trim(substr($trimmed, 0, $colon)));
                        if ($name === 'content-type') {
                            $contentType = trim(substr($trimmed, $colon + 1));
                        }
                    }
                    return $len;
                },
                CURLOPT_WRITEFUNCTION => static function ($curl, string $chunk) use (&$buffer, &$exceededMax, $safeMax): int {
                    $chunkLen = strlen($chunk);
                    if (strlen($buffer) + $chunkLen > $safeMax) {
                        $exceededMax = true;
                        return 0;
                    }
                    $buffer .= $chunk;
                    return $chunkLen;
                },
            ];
            if (defined('CURLOPT_PROTOCOLS_STR')) {
                $curlOpts[CURLOPT_PROTOCOLS_STR] = 'https';
            } else {
                $curlOpts[CURLOPT_PROTOCOLS] = CURLPROTO_HTTPS;
            }
            if (defined('CURLOPT_REDIR_PROTOCOLS_STR')) {
                $curlOpts[CURLOPT_REDIR_PROTOCOLS_STR] = 'https';
            } else {
                $curlOpts[CURLOPT_REDIR_PROTOCOLS] = CURLPROTO_HTTPS;
            }
            curl_setopt_array($ch, $curlOpts);

            curl_exec($ch);
            if ($upstreamStatus === 0) {
                $upstreamStatus = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
            }
            unset($ch);

            if ($upstreamStatus === 401 && $attempt === 1) {
                continue;
            }

            return [
                'status' => $upstreamStatus,
                'contentType' => $contentType,
                'bytes' => $buffer,
                'exceededMax' => $exceededMax,
            ];
        }

        return [
            'status' => 502,
            'contentType' => '',
            'bytes' => '',
            'exceededMax' => false,
        ];
    }

    /**
     * Hardened cURL streaming execution for Google Drive media downloads.
     *
     * @param callable(int, array<string, string>): bool $onHeadersReady Return false to abort before flushing body
     * @param callable(string): bool $onChunk Return false to abort stream immediately
     * @return array{status: int, headers: array<string, string>, curlErrno: int, abortedByCallback: bool}
     */
    public function executeAudioStream(
        string $fileId,
        ?string $rangeHeader,
        bool $forceRefresh,
        callable $onHeadersReady,
        callable $onChunk,
    ): array {
        if (!self::isValidDriveId($fileId)) {
            throw new HttpException(400, 'INVALID_TRACK_ID', 'Invalid Google Drive file ID');
        }

        $accessToken = $this->oauth->getValidAccessToken($forceRefresh);
        $upstreamUrl = sprintf(
            'https://www.googleapis.com/drive/v3/files/%s?alt=media&supportsAllDrives=true',
            rawurlencode($fileId)
        );

        $reqHeaders = ['Authorization: Bearer ' . $accessToken];
        if ($rangeHeader !== null && $rangeHeader !== '') {
            $reqHeaders[] = 'Range: ' . $rangeHeader;
        }

        $ch = curl_init($upstreamUrl);
        if ($ch === false) {
            throw new HttpException(502, 'UPSTREAM_STREAM_ERROR', 'Failed to initialize audio stream client');
        }

        $upstreamStatus = 0;
        /** @var array<string, string> $upstreamHeaders */
        $upstreamHeaders = [];
        $headersDispatched = false;
        $abortedByCallback = false;

        $curlOpts = [
            CURLOPT_HTTPGET => true,
            CURLOPT_HTTPHEADER => $reqHeaders,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_MAXREDIRS => 3,
            CURLOPT_UNRESTRICTED_AUTH => false,
            CURLOPT_CONNECTTIMEOUT => 15,
            CURLOPT_TIMEOUT => 0,
            CURLOPT_LOW_SPEED_LIMIT => 1024,
            CURLOPT_LOW_SPEED_TIME => 30,
            CURLOPT_HEADERFUNCTION => static function ($curl, string $headerLine) use (&$upstreamStatus, &$upstreamHeaders): int {
                $len = strlen($headerLine);
                $trimmed = trim($headerLine);
                if ($trimmed === '') {
                    return $len;
                }
                if (preg_match('#^HTTP/\d(?:\.\d)?\s+(\d{3})#i', $trimmed, $m) === 1) {
                    // Reset header map on each new HTTP status line (e.g., after 302 redirect)
                    $upstreamStatus = (int) $m[1];
                    $upstreamHeaders = [];
                    return $len;
                }
                $colon = strpos($trimmed, ':');
                if ($colon !== false) {
                    $name = strtolower(trim(substr($trimmed, 0, $colon)));
                    $val = trim(substr($trimmed, $colon + 1));
                    $upstreamHeaders[$name] = $val;
                }
                return $len;
            },
            CURLOPT_WRITEFUNCTION => static function ($curl, string $chunk) use (
                &$upstreamStatus,
                &$upstreamHeaders,
                &$headersDispatched,
                &$abortedByCallback,
                $onHeadersReady,
                $onChunk
            ): int {
                if (!$headersDispatched) {
                    $headersDispatched = true;
                    if (!$onHeadersReady($upstreamStatus, $upstreamHeaders)) {
                        $abortedByCallback = true;
                        return 0;
                    }
                }
                if (!$onChunk($chunk)) {
                    $abortedByCallback = true;
                    return 0;
                }
                return strlen($chunk);
            },
        ];
        if (defined('CURLOPT_PROTOCOLS_STR')) {
            $curlOpts[CURLOPT_PROTOCOLS_STR] = 'https';
        } else {
            $curlOpts[CURLOPT_PROTOCOLS] = CURLPROTO_HTTPS;
        }
        if (defined('CURLOPT_REDIR_PROTOCOLS_STR')) {
            $curlOpts[CURLOPT_REDIR_PROTOCOLS_STR] = 'https';
        } else {
            $curlOpts[CURLOPT_REDIR_PROTOCOLS] = CURLPROTO_HTTPS;
        }
        curl_setopt_array($ch, $curlOpts);

        curl_exec($ch);
        $curlErrno = curl_errno($ch);
        if ($upstreamStatus === 0) {
            $upstreamStatus = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        }
        unset($ch);

        // If upstream returned empty body (e.g., 200/206 with 0 bytes or 401/404 with empty body)
        if (!$headersDispatched && $upstreamStatus > 0) {
            $headersDispatched = true;
            if (!$onHeadersReady($upstreamStatus, $upstreamHeaders)) {
                $abortedByCallback = true;
            }
        }

        return [
            'status' => $upstreamStatus,
            'headers' => $upstreamHeaders,
            'curlErrno' => $curlErrno,
            'abortedByCallback' => $abortedByCallback,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function fetchDriveJson(string $url): array
    {
        $token = $this->oauth->getValidAccessToken(false);
        $res = $this->curlGetJson($url, $token);

        if ($res['status'] === 401) {
            $token = $this->oauth->getValidAccessToken(true);
            $res = $this->curlGetJson($url, $token);
        }

        if ($res['status'] === 401) {
            throw new HttpException(401, 'DRIVE_UNAUTHORIZED', 'Google Drive authentication expired');
        }
        if ($res['status'] === 403) {
            throw new HttpException(403, 'DRIVE_FORBIDDEN', 'Google Drive denied access to this resource');
        }
        if ($res['status'] === 404) {
            throw new HttpException(404, 'DRIVE_NOT_FOUND', 'Requested Google Drive folder or file not found');
        }
        if ($res['status'] < 200 || $res['status'] >= 300) {
            Response::logError('Google Drive API request failed', ['status' => $res['status']], $this->config->errorLogPath);
            throw new HttpException(502, 'DRIVE_API_ERROR', 'Google Drive API returned an error');
        }

        $decoded = json_decode($res['body'], true);
        if (!is_array($decoded)) {
            throw new HttpException(502, 'DRIVE_API_ERROR', 'Invalid JSON response from Google Drive API');
        }

        /** @var array<string, mixed> $decoded */
        return $decoded;
    }

    /**
     * Reuses a persistent HTTP/2 keep-alive cURL handle with gzip compression
     * to avoid repeated TCP+TLS handshakes during multi-folder Drive syncs.
     *
     * @return array{status: int, body: string}
     */
    private function curlGetJson(string $url, string $accessToken): array
    {
        if ($this->jsonCurl === null) {
            $ch = curl_init();
            if ($ch === false) {
                throw new HttpException(502, 'DRIVE_API_ERROR', 'Failed to initialize HTTPS client');
            }
            $this->jsonCurl = $ch;
        }

        $ch = $this->jsonCurl;
        $curlOpts = [
            CURLOPT_URL => $url,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPGET => true,
            CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $accessToken],
            CURLOPT_ENCODING => '',
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT => 25,
            CURLOPT_TCP_KEEPALIVE => 1,
        ];
        if (defined('CURL_HTTP_VERSION_2_0')) {
            $curlOpts[CURLOPT_HTTP_VERSION] = CURL_HTTP_VERSION_2_0;
        }
        if (defined('CURLOPT_PROTOCOLS_STR')) {
            $curlOpts[CURLOPT_PROTOCOLS_STR] = 'https';
        } else {
            $curlOpts[CURLOPT_PROTOCOLS] = CURLPROTO_HTTPS;
        }
        curl_setopt_array($ch, $curlOpts);

        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $errno = curl_errno($ch);

        if ($errno !== 0 || !is_string($body)) {
            // Reset handle on transport failure so subsequent retries open a clean connection
            $this->jsonCurl = null;
            Response::logError('Google Drive HTTPS request failed', ['curlErrno' => $errno], $this->config->errorLogPath);
            throw new HttpException(502, 'DRIVE_API_ERROR', 'Failed to communicate with Google Drive API');
        }

        return ['status' => $status, 'body' => $body];
    }
}
