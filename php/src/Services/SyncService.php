<?php
declare(strict_types=1);

namespace BlackMusic\Services;

use BlackMusic\Config;
use BlackMusic\Http\HttpException;
use BlackMusic\Http\Response;
use PDO;

final class SyncService
{
    public const MAX_SYNC_DEPTH = 10;
    private const STALE_SYNC_SECONDS = 300; // 5 minutes
    private const CANCEL_FLAG_KEY = 'sync_cancel_requested';
    public const MAX_COVER_SIZE_BYTES = 5242880; // 5 MiB

    private const ALLOWED_COVER_IMAGE_MIMES = [
        'image/jpeg' => true,
        'image/png' => true,
        'image/webp' => true,
    ];

    private const COVER_EXTENSIONS = [
        'jpg' => true,
        'jpeg' => true,
        'png' => true,
        'webp' => true,
    ];

    private const COVER_PRIORITY_PREFIXES = [
        'cover',
        'folder',
        'front',
        'album',
        'artwork',
        'thumb',
        'disc',
    ];

    public function __construct(
        private readonly PDO $pdo,
        private readonly DriveService $drive,
        private readonly SettingsService $settings,
        private readonly Config $config,
    ) {}

    /**
     * Strict audio MIME normalization (Astra security rule):
     * Extension fallback is ONLY allowed when Drive's MIME is missing,
     * generic binary (application/octet-stream), or an audio/* subtype.
     * Explicit non-audio MIMEs (e.g. application/pdf, text/html) MUST be rejected even with .mp3!
     */
    public static function normalizeAudioMime(?string $mimeType, string $fileName): ?string
    {
        $loweredMime = $mimeType !== null ? strtolower(trim($mimeType)) : '';
        if (isset(DriveService::ALLOWED_AUDIO_MIMES[$loweredMime])) {
            return $loweredMime;
        }

        $allowExtensionFallback =
            $loweredMime === '' ||
            $loweredMime === 'application/octet-stream' ||
            str_starts_with($loweredMime, 'audio/');

        if (!$allowExtensionFallback) {
            return null;
        }

        $ext = strtolower((string) pathinfo($fileName, PATHINFO_EXTENSION));
        if ($ext !== '') {
            $dotExt = '.' . $ext;
            if (isset(DriveService::AUDIO_EXTENSION_TO_MIME[$dotExt])) {
                return DriveService::AUDIO_EXTENSION_TO_MIME[$dotExt];
            }
        }

        return null;
    }

    /**
     * Selects the best valid cover image Drive file ID from a folder's entries (ZERO extra Drive API calls).
     * Strictly allows only JPEG/PNG/WebP <= 5 MiB (NEVER SVG or HTML).
     *
     * @param list<array<string, mixed>> $files
     */
    public static function selectFolderCoverId(array $files, bool $hasAudioInFolder): ?string
    {
        $bestPriorityRank = PHP_INT_MAX;
        $bestPriorityId = null;
        $firstValidImageId = null;

        foreach ($files as $file) {
            $fileId = is_string($file['id'] ?? null) ? $file['id'] : '';
            if (!DriveService::isValidDriveId($fileId)) {
                continue;
            }

            $mime = is_string($file['mimeType'] ?? null) ? strtolower(trim($file['mimeType'])) : '';
            if (!isset(self::ALLOWED_COVER_IMAGE_MIMES[$mime])) {
                continue;
            }

            $size = isset($file['size']) && is_numeric($file['size']) ? (int) $file['size'] : 0;
            if ($size <= 0 || $size > self::MAX_COVER_SIZE_BYTES) {
                continue;
            }

            if ($firstValidImageId === null) {
                $firstValidImageId = $fileId;
            }

            $fileName = is_string($file['name'] ?? null) ? trim($file['name']) : '';
            $ext = strtolower((string) pathinfo($fileName, PATHINFO_EXTENSION));
            if ($ext === '' || !isset(self::COVER_EXTENSIONS[$ext])) {
                continue;
            }

            $base = strtolower(trim((string) pathinfo($fileName, PATHINFO_FILENAME)));
            foreach (self::COVER_PRIORITY_PREFIXES as $rank => $prefix) {
                if ($base === $prefix || str_starts_with($base, $prefix)) {
                    if ($rank < $bestPriorityRank) {
                        $bestPriorityRank = $rank;
                        $bestPriorityId = $fileId;
                    }
                    break;
                }
            }
        }

        if ($bestPriorityId !== null) {
            return $bestPriorityId;
        }

        return $hasAudioInFolder ? $firstValidImageId : null;
    }

    /**
     * Extracts album disc number and track number from a Drive filename and relative folder path.
     * Supports prefixes like "01 - ", "01. ", "1) ", "(01) ", "1-03 - ", "Pista 02 - ", "Track 3",
     * middle dash numbers like "Artist - 01 - Title", and disc folders like "Album/CD 2".
     *
     * @return array{trackNumber: ?int, discNumber: ?int}
     */
    public static function extractTrackPosition(string $fileName, string $folderPath = ''): array
    {
        $ext = (string) pathinfo($fileName, PATHINFO_EXTENSION);
        $base = $ext !== '' ? substr($fileName, 0, -(strlen($ext) + 1)) : $fileName;
        $base = trim($base);

        $discNumber = null;
        $trackNumber = null;

        // 1. Check folder path for disc indicator (e.g. "Album/CD 2", "Album/Disco 1")
        if ($folderPath !== '' && preg_match('/\b(?:cd|disc|disco)\s*0*([1-9]\d?)\b/i', $folderPath, $m) === 1) {
            $discNumber = (int) $m[1];
        }

        if ($base === '') {
            return ['trackNumber' => null, 'discNumber' => $discNumber];
        }

        // 2. Leading "CD2 - 03 - Title" or "Disc 1 - 02. Title"
        if (preg_match('/^(?:cd|disc|disco)\s*0*([1-9]\d?)\s*[-._\s]+\s*(?:(?:track|pista)\s*)?0*(\d{1,3})(?:\s*[-._)]\s*|\s+|$)/i', $base, $m) === 1) {
            $discNumber = (int) $m[1];
            $trackNumber = (int) $m[2];
            return ['trackNumber' => $trackNumber, 'discNumber' => $discNumber];
        }

        // 3. Leading "1-03 - Title", "2.05 Title", "1-01. Title" (disc 1..20, track 0..999)
        if (preg_match('/^0*([1-9]|1\d|20)[-.]0*(\d{1,3})(?:\s*[-._)]\s*|\s+(?=\S)|$)/', $base, $m) === 1) {
            $discNumber = (int) $m[1];
            $trackNumber = (int) $m[2];
            return ['trackNumber' => $trackNumber, 'discNumber' => $discNumber];
        }

        // 4. Leading labeled track: "Pista 1", "Track 02 - Title", "No. 3", "#04"
        if (preg_match('/^(?:track|pista|no\.?|n°|nº|#)\s*0*(\d{1,3})(?:\s*[-._):]\s*|\s+|$)/i', $base, $m) === 1) {
            $trackNumber = (int) $m[1];
            return ['trackNumber' => $trackNumber, 'discNumber' => $discNumber];
        }

        // 5. Leading bracketed track: "(01) Title" or "[02] Title"
        if (preg_match('/^[\[(]\s*0*(\d{1,3})\s*[\])](?:\s*[-._]?\s*|$)/', $base, $m) === 1) {
            $trackNumber = (int) $m[1];
            return ['trackNumber' => $trackNumber, 'discNumber' => $discNumber];
        }

        // 6. Leading track number with explicit punctuation separator: "01 - Title", "01. Title", "1) Title", "01_Title"
        if (preg_match('/^0*(\d{1,3})\s*[-._)]\s*(?=\S)/', $base, $m) === 1) {
            $trackNumber = (int) $m[1];
            return ['trackNumber' => $trackNumber, 'discNumber' => $discNumber];
        }

        // 7. Leading 1–2 digit track number separated by space: "01 Title", "2 Title" (avoids 3-4 digit titles like "100 Años" or "1984")
        if (preg_match('/^0*([0-9]{1,2})\s+(?=\S)/', $base, $m) === 1) {
            $trackNumber = (int) $m[1];
            return ['trackNumber' => $trackNumber, 'discNumber' => $discNumber];
        }

        // 8. Purely numeric filename: "01.mp3", "2.flac"
        if (preg_match('/^0*(\d{1,3})$/', $base, $m) === 1) {
            $trackNumber = (int) $m[1];
            return ['trackNumber' => $trackNumber, 'discNumber' => $discNumber];
        }

        // 9. Middle dash-separated track number: "Artist - 01 - Title" or "Artist - Album - 02 - Title"
        if (preg_match('/\s+-\s+(?:(?:track|pista)\s*)?0*(\d{1,3})(?:\s+-\s+|\s*\.\s*)/i', $base, $m) === 1) {
            $trackNumber = (int) $m[1];
            return ['trackNumber' => $trackNumber, 'discNumber' => $discNumber];
        }

        // 10. Labeled track anywhere in filename: "Canción (Pista 3)", "Song - Track 4"
        if (preg_match('/(?:^|[\s(\[-])(?:track|pista)\s*0*(\d{1,3})(?:[\s)\]-]|$)/i', $base, $m) === 1) {
            $trackNumber = (int) $m[1];
            return ['trackNumber' => $trackNumber, 'discNumber' => $discNumber];
        }

        return ['trackNumber' => $trackNumber, 'discNumber' => $discNumber];
    }

    /**
     * Parses track metadata from Drive filename & relative folder path.
     *
     * @return array{title: string, artist: string, album: string, trackNumber: ?int, discNumber: ?int}
     */
    public static function parseTrackMetadata(string $fileName, string $folderPath): array
    {
        $position = self::extractTrackPosition($fileName, $folderPath);

        $ext = (string) pathinfo($fileName, PATHINFO_EXTENSION);
        $base = $ext !== '' ? substr($fileName, 0, -(strlen($ext) + 1)) : $fileName;
        $base = trim($base);
        if ($base === '') {
            $base = trim($fileName) !== '' ? trim($fileName) : 'Untitled Track';
        }

        // Strip leading disc-track or track numbers like "1-03 - ", "01 - ", "01. ", "1) ", or "01 "
        $cleaned = trim((string) (preg_replace('/^(?:(?:[1-9]|1\d|20)[-.])?\d{1,3}\s*(?:[-._)]\s*|\s+(?=\S))/', '', $base) ?? $base));
        if ($cleaned === '') {
            $cleaned = $base;
        }

        $rawDashParts = preg_split('/\s+-\s+/', $cleaned) ?: [];
        $dashParts = [];
        foreach ($rawDashParts as $part) {
            $t = trim($part);
            if ($t !== '') {
                $dashParts[] = $t;
            }
        }

        $pathParts = [];
        foreach (explode('/', $folderPath) as $part) {
            $t = trim($part);
            if ($t !== '') {
                $pathParts[] = $t;
            }
        }

        $artist = '';
        $album = '';
        $title = $cleaned;

        if (count($dashParts) >= 3) {
            $artist = $dashParts[0];
            $album = $dashParts[1];
            $title = implode(' - ', array_slice($dashParts, 2));
        } elseif (count($dashParts) === 2) {
            $artist = $dashParts[0];
            $title = $dashParts[1];
        }

        if ($album === '' && count($pathParts) >= 1) {
            $album = $pathParts[count($pathParts) - 1];
        }
        if ($artist === '' && count($pathParts) >= 2) {
            $artist = $pathParts[count($pathParts) - 2];
        }

        return [
            'title' => mb_substr($title !== '' ? $title : 'Untitled Track', 0, 300, 'UTF-8'),
            'artist' => mb_substr($artist !== '' ? $artist : 'Unknown Artist', 0, 200, 'UTF-8'),
            'album' => mb_substr($album !== '' ? $album : 'Unknown Album', 0, 200, 'UTF-8'),
            'trackNumber' => $position['trackNumber'],
            'discNumber' => $position['discNumber'],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function getStatus(): array
    {
        $folderId = $this->settings->get('selected_folder_id');
        $folderName = $this->settings->get('selected_folder_name');
        $lastSyncAt = $this->settings->get('last_sync_at');

        $default = [
            'status' => 'idle',
            'folderId' => $folderId,
            'folderName' => $folderName,
            'startedAt' => null,
            'finishedAt' => null,
            'lastSyncAt' => $lastSyncAt,
            'foldersScanned' => 0,
            'filesFound' => 0,
            'tracksAdded' => 0,
            'tracksUpdated' => 0,
            'tracksRemoved' => 0,
            'error' => null,
        ];

        $raw = $this->settings->get('sync_status_json');
        if ($raw === null || $raw === '') {
            return $default;
        }

        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            return $default;
        }

        $status = array_merge($default, $decoded);
        if ($status['status'] !== 'syncing') {
            $status['folderId'] = $folderId;
            $status['folderName'] = $folderName;
        }
        $status['lastSyncAt'] = $lastSyncAt ?? $status['lastSyncAt'];
        unset($status['heartbeatAt']);

        return $status;
    }

    /**
     * Signals an active Drive sync to stop cleanly between batches and marks status as cancelled
     * so the user can restart synchronization immediately without waiting for stale locks.
     *
     * @return array<string, mixed>
     */
    public function requestCancel(): array
    {
        $this->settings->set(self::CANCEL_FLAG_KEY, '1');
        $current = $this->getStatus();

        if (($current['status'] ?? '') === 'syncing') {
            $finishedAt = gmdate('Y-m-d\TH:i:s\Z');
            $updated = array_merge($current, [
                'status' => 'cancelled',
                'finishedAt' => $finishedAt,
                'error' => null,
                'heartbeatAt' => time(),
            ]);
            $this->persistProgress($updated);
            unset($updated['heartbeatAt']);
            return $updated;
        }

        return $current;
    }

    private function isCancelRequested(): bool
    {
        return $this->settings->get(self::CANCEL_FLAG_KEY) === '1';
    }

    /**
     * Runs synchronous shared-hosting-safe BFS Drive folder sync with incremental SQLite progress
     * and zero-extra-call folder cover art detection & inheritance.
     *
     * @return array<string, mixed>
     */
    public function runSync(): array
    {
        $existingRaw = $this->settings->get('sync_status_json');
        if ($existingRaw !== null && $existingRaw !== '') {
            $existing = json_decode($existingRaw, true);
            if (
                is_array($existing) &&
                ($existing['status'] ?? '') === 'syncing' &&
                isset($existing['heartbeatAt']) &&
                is_int($existing['heartbeatAt']) &&
                (time() - $existing['heartbeatAt']) < self::STALE_SYNC_SECONDS
            ) {
                return $this->getStatus();
            }
        }

        $folderId = $this->settings->get('selected_folder_id');
        $folderName = $this->settings->get('selected_folder_name');

        if ($folderId === null || $folderId === '' || $folderName === null || $folderName === '') {
            throw new HttpException(
                400,
                'NO_FOLDER_SELECTED',
                'Please select a Google Drive music folder before syncing'
            );
        }

        @set_time_limit(180);
        @ignore_user_abort(true);

        return $this->syncTree(
            fn (string $id, ?string $pageToken): array => $this->drive->listFolderChildren($id, $pageToken),
            $folderId,
            $folderName,
            fn (array $ids, ?string $pageToken): array => $this->drive->listFoldersChildrenBatch($ids, $pageToken)
        );
    }

    /**
     * Core BFS synchronization engine (supports batched 25-folder `or` queries for 10x–25x faster scans).
     *
     * @param callable(string, ?string): array{files: list<array<string, mixed>>, nextPageToken: ?string} $listChildrenFn
     * @param null|callable(list<string>, ?string): array{files: list<array<string, mixed>>, nextPageToken: ?string} $listBatchFn
     * @return array<string, mixed>
     */
    public function syncTree(
        callable $listChildrenFn,
        string $folderId,
        string $folderName,
        ?callable $listBatchFn = null
    ): array {
        $startedAt = gmdate('Y-m-d\TH:i:s\Z');
        $this->settings->set(self::CANCEL_FLAG_KEY, '0');
        $progress = [
            'status' => 'syncing',
            'folderId' => $folderId,
            'folderName' => $folderName,
            'startedAt' => $startedAt,
            'finishedAt' => null,
            'lastSyncAt' => $this->settings->get('last_sync_at'),
            'foldersScanned' => 0,
            'filesFound' => 0,
            'tracksAdded' => 0,
            'tracksUpdated' => 0,
            'tracksRemoved' => 0,
            'error' => null,
            'heartbeatAt' => time(),
        ];
        $this->persistProgress($progress);

        /** @var array<string, true> $visitedFolderIds */
        $visitedFolderIds = [];
        /** @var array<string, true> $seenTrackIds */
        $seenTrackIds = [];
        /** @var list<array{folderId: string, folderPath: string, depth: int, inheritedCoverId: ?string}> $queue */
        $queue = [['folderId' => $folderId, 'folderPath' => '', 'depth' => 0, 'inheritedCoverId' => null]];

        $checkExistingStmt = $this->pdo->prepare(
            'SELECT name, title, artist, album, track_number, disc_number, mime_type, size_bytes, folder_id, folder_path, thumbnail_url, md5_checksum, drive_modified_time, is_available
             FROM tracks
             WHERE id = ?'
        );
        $upsertStmt = $this->pdo->prepare(
            'INSERT INTO tracks (
                id, name, title, artist, album, track_number, disc_number, mime_type, size_bytes, duration_ms,
                folder_id, folder_path, thumbnail_url, md5_checksum,
                is_favorite, play_count, last_played_at, drive_modified_time,
                is_available, created_at, updated_at
            ) VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL,
                ?, ?, ?, ?,
                0, 0, NULL, ?,
                1, ?, ?
            )
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                title = excluded.title,
                artist = excluded.artist,
                album = excluded.album,
                track_number = excluded.track_number,
                disc_number = excluded.disc_number,
                mime_type = excluded.mime_type,
                size_bytes = excluded.size_bytes,
                folder_id = excluded.folder_id,
                folder_path = excluded.folder_path,
                thumbnail_url = excluded.thumbnail_url,
                md5_checksum = excluded.md5_checksum,
                drive_modified_time = excluded.drive_modified_time,
                is_available = 1,
                updated_at = excluded.updated_at'
        );

        try {
            $batchLimit = $listBatchFn !== null ? DriveService::MAX_BATCH_FOLDER_IDS : 1;

            while ($queue !== []) {
                if ($this->isCancelRequested()) {
                    $finishedAt = gmdate('Y-m-d\TH:i:s\Z');
                    $this->settings->set(self::CANCEL_FLAG_KEY, '0');
                    $progress['status'] = 'cancelled';
                    $progress['finishedAt'] = $finishedAt;
                    $progress['error'] = null;
                    $progress['heartbeatAt'] = time();
                    $this->persistProgress($progress);
                    unset($progress['heartbeatAt']);
                    return $progress;
                }

                /** @var list<array{folderId: string, folderPath: string, depth: int, inheritedCoverId: ?string}> $batch */
                $batch = [];
                /** @var array<string, true> $batchIdSet */
                $batchIdSet = [];

                while ($queue !== [] && count($batch) < $batchLimit) {
                    $candidate = array_shift($queue);
                    if ($candidate['depth'] > self::MAX_SYNC_DEPTH) {
                        continue;
                    }
                    if (isset($visitedFolderIds[$candidate['folderId']])) {
                        continue;
                    }

                    // Never mix virtual 'root' alias with concrete Drive IDs in a multi-folder batch
                    // because Drive returns the concrete root ID in file.parents rather than 'root'
                    if ($candidate['folderId'] === 'root' && $batch !== []) {
                        array_unshift($queue, $candidate);
                        break;
                    }

                    $visitedFolderIds[$candidate['folderId']] = true;
                    $batch[] = $candidate;
                    $batchIdSet[$candidate['folderId']] = true;

                    if ($candidate['folderId'] === 'root') {
                        break;
                    }
                }

                if ($batch === []) {
                    continue;
                }

                $progress['foldersScanned'] += count($batch);

                /** @var array<string, list<array<string, mixed>>> $filesByFolderId */
                $filesByFolderId = [];
                foreach ($batch as $item) {
                    $filesByFolderId[$item['folderId']] = [];
                }

                if (count($batch) === 1 || $listBatchFn === null) {
                    $singleId = $batch[0]['folderId'];
                    $pageToken = null;
                    do {
                        $page = $listChildrenFn($singleId, $pageToken);
                        $pageToken = $page['nextPageToken'];
                        foreach ($page['files'] as $entry) {
                            $filesByFolderId[$singleId][] = $entry;
                        }
                    } while ($pageToken !== null && $pageToken !== '');
                } else {
                    $batchIds = array_values(array_map(static fn (array $item): string => $item['folderId'], $batch));
                    $pageToken = null;
                    do {
                        $page = $listBatchFn($batchIds, $pageToken);
                        $pageToken = $page['nextPageToken'];
                        foreach ($page['files'] as $entry) {
                            $parents = isset($entry['parents']) && is_array($entry['parents']) ? $entry['parents'] : [];
                            foreach ($parents as $parentId) {
                                if (is_string($parentId) && isset($batchIdSet[$parentId])) {
                                    $filesByFolderId[$parentId][] = $entry;
                                    break;
                                }
                            }
                        }
                    } while ($pageToken !== null && $pageToken !== '');
                }

                // Collect all audio upserts across the entire batch into a SINGLE SQLite transaction
                /** @var list<array{id: string, name: string, mime: string, raw: array<string, mixed>, folderId: string, folderPath: string, thumbnailUrl: ?string}> $batchAudioUpserts */
                $batchAudioUpserts = [];

                foreach ($batch as $current) {
                    $folderFiles = $filesByFolderId[$current['folderId']] ?? [];
                    /** @var list<array{id: string, name: string, mime: string, raw: array<string, mixed>}> $audioEntries */
                    $audioEntries = [];
                    /** @var list<array{id: string, name: string}> $subFolders */
                    $subFolders = [];

                    foreach ($folderFiles as $file) {
                        $fileId = is_string($file['id'] ?? null) ? $file['id'] : '';
                        if (!DriveService::isValidDriveId($fileId)) {
                            continue;
                        }

                        $fileName = is_string($file['name'] ?? null) ? $file['name'] : '';
                        $fileMime = is_string($file['mimeType'] ?? null) ? $file['mimeType'] : '';

                        if ($fileMime === DriveService::FOLDER_MIME_TYPE) {
                            $subFolders[] = ['id' => $fileId, 'name' => $fileName];
                            continue;
                        }

                        $normalizedMime = self::normalizeAudioMime($fileMime, $fileName);
                        if ($normalizedMime !== null) {
                            $audioEntries[] = [
                                'id' => $fileId,
                                'name' => $fileName,
                                'mime' => $normalizedMime,
                                'raw' => $file,
                            ];
                        }
                    }

                    // Resolve folder cover: prefer this folder's cover, else inherit from parent folder
                    $ownCoverId = self::selectFolderCoverId($folderFiles, $audioEntries !== []);
                    $resolvedCoverId = $ownCoverId ?? $current['inheritedCoverId'];
                    $thumbnailUrl = ($resolvedCoverId !== null && DriveService::isValidDriveId($resolvedCoverId))
                        ? ('/api/artwork/' . $resolvedCoverId)
                        : null;

                    // Enqueue child folders with resolvedCoverId for inheritance (e.g. Album/CD1/)
                    if ($current['depth'] < self::MAX_SYNC_DEPTH) {
                        foreach ($subFolders as $sub) {
                            if (!isset($visitedFolderIds[$sub['id']])) {
                                $childPath = $current['folderPath'] !== ''
                                    ? ($current['folderPath'] . '/' . $sub['name'])
                                    : $sub['name'];
                                $queue[] = [
                                    'folderId' => $sub['id'],
                                    'folderPath' => $childPath,
                                    'depth' => $current['depth'] + 1,
                                    'inheritedCoverId' => $resolvedCoverId,
                                ];
                            }
                        }
                    }

                    foreach ($audioEntries as $audio) {
                        $batchAudioUpserts[] = [
                            'id' => $audio['id'],
                            'name' => $audio['name'],
                            'mime' => $audio['mime'],
                            'raw' => $audio['raw'],
                            'folderId' => $current['folderId'],
                            'folderPath' => $current['folderPath'],
                            'thumbnailUrl' => $thumbnailUrl,
                        ];
                    }
                }

                if ($batchAudioUpserts !== []) {
                    $this->pdo->beginTransaction();
                    try {
                        foreach ($batchAudioUpserts as $audio) {
                            $progress['filesFound']++;
                            $seenTrackIds[$audio['id']] = true;

                            $outcome = $this->upsertTrackWithDiff(
                                $checkExistingStmt,
                                $upsertStmt,
                                $audio['id'],
                                $audio['name'],
                                $audio['mime'],
                                $audio['raw'],
                                $audio['folderId'],
                                $audio['folderPath'],
                                $audio['thumbnailUrl']
                            );

                            if ($outcome === 'added') {
                                $progress['tracksAdded']++;
                            } elseif ($outcome === 'updated') {
                                $progress['tracksUpdated']++;
                            }
                        }
                        $this->pdo->commit();
                    } catch (\Throwable $batchErr) {
                        if ($this->pdo->inTransaction()) {
                            $this->pdo->rollBack();
                        }
                        throw $batchErr;
                    }
                }

                $progress['heartbeatAt'] = time();
                $this->persistProgress($progress);
            }

            // If cancellation was requested during the last batch, skip soft-removal so existing tracks stay intact
            if ($this->isCancelRequested()) {
                $finishedAt = gmdate('Y-m-d\TH:i:s\Z');
                $this->settings->set(self::CANCEL_FLAG_KEY, '0');
                $progress['status'] = 'cancelled';
                $progress['finishedAt'] = $finishedAt;
                $progress['error'] = null;
                $progress['heartbeatAt'] = time();
                $this->persistProgress($progress);
                unset($progress['heartbeatAt']);
                return $progress;
            }

            // Soft-remove tracks no longer present in the synced folder tree in a single transaction
            $availableRows = $this->pdo->query('SELECT id FROM tracks WHERE is_available = 1')->fetchAll();
            $markUnavailableStmt = $this->pdo->prepare(
                'UPDATE tracks SET is_available = 0, updated_at = ? WHERE id = ?'
            );
            $finishedAt = gmdate('Y-m-d\TH:i:s\Z');

            $removed = 0;
            $this->pdo->beginTransaction();
            try {
                foreach ($availableRows as $row) {
                    $id = (string) $row['id'];
                    if (!isset($seenTrackIds[$id])) {
                        $markUnavailableStmt->execute([$finishedAt, $id]);
                        $removed++;
                    }
                }
                $this->pdo->commit();
            } catch (\Throwable $remErr) {
                if ($this->pdo->inTransaction()) {
                    $this->pdo->rollBack();
                }
                throw $remErr;
            }

            $this->settings->set('last_sync_at', $finishedAt);

            $progress['status'] = 'completed';
            $progress['finishedAt'] = $finishedAt;
            $progress['lastSyncAt'] = $finishedAt;
            $progress['tracksRemoved'] = $removed;
            $progress['error'] = null;
            $progress['heartbeatAt'] = time();
            $this->persistProgress($progress);

            unset($progress['heartbeatAt']);
            return $progress;
        } catch (\Throwable $e) {
            $finishedAt = gmdate('Y-m-d\TH:i:s\Z');
            $message = $e instanceof HttpException
                ? $e->getMessage()
                : 'Folder synchronization failed due to an upstream error';

            Response::logError('Drive folder sync failed', [
                'code' => $e instanceof HttpException ? $e->errorCode : 'SYNC_ERROR',
            ], $this->config->errorLogPath);

            $progress['status'] = 'error';
            $progress['finishedAt'] = $finishedAt;
            $progress['error'] = $message;
            $progress['heartbeatAt'] = time();
            $this->persistProgress($progress);

            unset($progress['heartbeatAt']);
            return $progress;
        }
    }

    /**
     * Public helper for incremental diff upsert (also directly testable).
     *
     * @param array<string, mixed> $file
     * @return 'added'|'updated'|'unchanged'|'skipped'
     */
    public function upsertDiscoveredFile(
        array $file,
        string $folderId,
        string $folderPath,
        ?string $thumbnailUrl = null,
    ): string {
        $fileId = is_string($file['id'] ?? null) ? $file['id'] : '';
        if (!DriveService::isValidDriveId($fileId)) {
            return 'skipped';
        }
        $fileName = is_string($file['name'] ?? null) ? $file['name'] : '';
        $fileMime = is_string($file['mimeType'] ?? null) ? $file['mimeType'] : '';
        $normalizedMime = self::normalizeAudioMime($fileMime, $fileName);
        if ($normalizedMime === null) {
            return 'skipped';
        }

        $checkExistingStmt = $this->pdo->prepare(
            'SELECT name, title, artist, album, track_number, disc_number, mime_type, size_bytes, folder_id, folder_path, thumbnail_url, md5_checksum, drive_modified_time, is_available
             FROM tracks
             WHERE id = ?'
        );
        $upsertStmt = $this->pdo->prepare(
            'INSERT INTO tracks (
                id, name, title, artist, album, track_number, disc_number, mime_type, size_bytes, duration_ms,
                folder_id, folder_path, thumbnail_url, md5_checksum,
                is_favorite, play_count, last_played_at, drive_modified_time,
                is_available, created_at, updated_at
            ) VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL,
                ?, ?, ?, ?,
                0, 0, NULL, ?,
                1, ?, ?
            )
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                title = excluded.title,
                artist = excluded.artist,
                album = excluded.album,
                track_number = excluded.track_number,
                disc_number = excluded.disc_number,
                mime_type = excluded.mime_type,
                size_bytes = excluded.size_bytes,
                folder_id = excluded.folder_id,
                folder_path = excluded.folder_path,
                thumbnail_url = excluded.thumbnail_url,
                md5_checksum = excluded.md5_checksum,
                drive_modified_time = excluded.drive_modified_time,
                is_available = 1,
                updated_at = excluded.updated_at'
        );

        return $this->upsertTrackWithDiff(
            $checkExistingStmt,
            $upsertStmt,
            $fileId,
            $fileName,
            $normalizedMime,
            $file,
            $folderId,
            $folderPath,
            $thumbnailUrl
        );
    }

    /**
     * Skips SQL UPDATE when all synced metadata fields + thumbnail_url + availability are unchanged.
     *
     * @param array<string, mixed> $file
     * @return 'added'|'updated'|'unchanged'
     */
    private function upsertTrackWithDiff(
        \PDOStatement $checkExistingStmt,
        \PDOStatement $upsertStmt,
        string $fileId,
        string $fileName,
        string $normalizedMime,
        array $file,
        string $folderId,
        string $folderPath,
        ?string $thumbnailUrl,
    ): string {
        $metadata = self::parseTrackMetadata($fileName, $folderPath);
        $truncatedName = mb_substr($fileName, 0, 500, 'UTF-8');
        $truncatedPath = mb_substr($folderPath, 0, 1000, 'UTF-8');
        $sizeBytes = isset($file['size']) && is_numeric($file['size'])
            ? max(0, (int) $file['size'])
            : 0;
        $md5 = is_string($file['md5Checksum'] ?? null) ? $file['md5Checksum'] : null;
        $modTime = is_string($file['modifiedTime'] ?? null) ? $file['modifiedTime'] : null;

        $checkExistingStmt->execute([$fileId]);
        $existing = $checkExistingStmt->fetch();

        if (is_array($existing)) {
            $existingThumb = $existing['thumbnail_url'] !== null ? (string) $existing['thumbnail_url'] : null;
            $existingMd5 = $existing['md5_checksum'] !== null ? (string) $existing['md5_checksum'] : null;
            $existingModTime = $existing['drive_modified_time'] !== null ? (string) $existing['drive_modified_time'] : null;
            $existingTrackNum = $existing['track_number'] !== null ? (int) $existing['track_number'] : null;
            $existingDiscNum = $existing['disc_number'] !== null ? (int) $existing['disc_number'] : null;

            $isUnchanged =
                (string) $existing['name'] === $truncatedName &&
                (string) $existing['title'] === $metadata['title'] &&
                (string) $existing['artist'] === $metadata['artist'] &&
                (string) $existing['album'] === $metadata['album'] &&
                $existingTrackNum === $metadata['trackNumber'] &&
                $existingDiscNum === $metadata['discNumber'] &&
                (string) $existing['mime_type'] === $normalizedMime &&
                (int) $existing['size_bytes'] === $sizeBytes &&
                (string) $existing['folder_id'] === $folderId &&
                (string) $existing['folder_path'] === $truncatedPath &&
                $existingThumb === $thumbnailUrl &&
                $existingMd5 === $md5 &&
                $existingModTime === $modTime &&
                (int) $existing['is_available'] === 1;

            if ($isUnchanged) {
                return 'unchanged';
            }
        }

        $now = gmdate('Y-m-d\TH:i:s\Z');
        $upsertStmt->execute([
            $fileId,
            $truncatedName,
            $metadata['title'],
            $metadata['artist'],
            $metadata['album'],
            $metadata['trackNumber'],
            $metadata['discNumber'],
            $normalizedMime,
            $sizeBytes,
            $folderId,
            $truncatedPath,
            $thumbnailUrl,
            $md5,
            $modTime,
            $now,
            $now,
        ]);

        return is_array($existing) ? 'updated' : 'added';
    }

    /**
     * @param array<string, mixed> $progress
     */
    private function persistProgress(array $progress): void
    {
        $encoded = json_encode($progress, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if ($encoded !== false) {
            $this->settings->set('sync_status_json', $encoded);
        }
    }
}
