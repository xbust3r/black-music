<?php
declare(strict_types=1);

namespace BlackMusic\Services;

use BlackMusic\Db\Dialect;
use BlackMusic\Http\HttpException;
use PDO;

final class LibraryService
{
    private const SORT_COLUMN_MAP = [
        'title' => 'title',
        'artist' => 'artist',
        'album' => 'album',
        'playCount' => 'play_count',
        'lastPlayedAt' => 'last_played_at',
        'recent' => 'last_played_at',
        'sizeBytes' => 'size_bytes',
        'createdAt' => 'created_at',
        'modifiedAt' => 'drive_modified_time',
    ];

    private const TEXT_SORT_KEYS = [
        'title' => true,
        'artist' => true,
        'album' => true,
    ];

    public function __construct(
        private readonly PDO $pdo,
        private readonly SettingsService $settings,
    ) {}

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    public static function mapTrackRow(array $row): array
    {
        $id = (string) $row['id'];
        $name = (string) $row['name'];
        $folderPath = (string) ($row['folder_path'] ?? '');
        $trackNumber = isset($row['track_number']) && $row['track_number'] !== null ? (int) $row['track_number'] : null;
        $discNumber = isset($row['disc_number']) && $row['disc_number'] !== null ? (int) $row['disc_number'] : null;
        if ($trackNumber === null && $discNumber === null) {
            $derived = SyncService::extractTrackPosition($name, $folderPath);
            $trackNumber = $derived['trackNumber'];
            $discNumber = $derived['discNumber'];
        }
        return [
            'id' => $id,
            'name' => $name,
            'title' => (string) $row['title'],
            'artist' => (string) $row['artist'],
            'album' => (string) $row['album'],
            'trackNumber' => $trackNumber,
            'discNumber' => $discNumber,
            'mimeType' => (string) $row['mime_type'],
            'sizeBytes' => (int) ($row['size_bytes'] ?? 0),
            'durationMs' => isset($row['duration_ms']) && $row['duration_ms'] !== null ? (int) $row['duration_ms'] : null,
            'folderId' => (string) $row['folder_id'],
            'folderPath' => $folderPath,
            'artworkUrl' => isset($row['thumbnail_url']) && is_string($row['thumbnail_url']) && $row['thumbnail_url'] !== ''
                ? $row['thumbnail_url']
                : null,
            'isFavorite' => ((int) ($row['is_favorite'] ?? 0)) === 1,
            'playCount' => (int) ($row['play_count'] ?? 0),
            'lastPlayedAt' => isset($row['last_played_at']) && $row['last_played_at'] !== null ? (string) $row['last_played_at'] : null,
            'driveModifiedTime' => isset($row['drive_modified_time']) && $row['drive_modified_time'] !== null ? (string) $row['drive_modified_time'] : null,
            'streamUrl' => '/api/stream/' . rawurlencode($id),
            'createdAt' => (string) $row['created_at'],
            'updatedAt' => (string) $row['updated_at'],
        ];
    }

    /**
     * @param array{q?: ?string, artist?: ?string, album?: ?string, favorite?: ?bool, sort?: ?string, order?: ?string, limit?: ?int, offset?: ?int} $query
     * @return array{tracks: list<array<string, mixed>>, total: int, limit: int, offset: int}
     */
    public function listTracks(array $query): array
    {
        $conditions = ['is_available = 1'];
        $params = [];

        $nocase = Dialect::collateNocase($this->pdo);

        if (isset($query['q']) && trim($query['q']) !== '') {
            $search = trim($query['q']);
            if (mb_strlen($search, 'UTF-8') > 200) {
                throw new HttpException(400, 'INVALID_QUERY', 'Search query must be <= 200 characters');
            }
            $escaped = str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $search);
            $like = '%' . $escaped . '%';
            $conditions[] = "(title LIKE ? ESCAPE '!' OR artist LIKE ? ESCAPE '!' OR album LIKE ? ESCAPE '!' OR name LIKE ? ESCAPE '!')";
            $params[] = $like;
            $params[] = $like;
            $params[] = $like;
            $params[] = $like;
        }

        if (isset($query['artist']) && trim($query['artist']) !== '') {
            $artist = trim($query['artist']);
            if (mb_strlen($artist, 'UTF-8') > 200) {
                throw new HttpException(400, 'INVALID_QUERY', 'Artist filter must be <= 200 characters');
            }
            $conditions[] = "artist = ?{$nocase}";
            $params[] = $artist;
        }

        if (isset($query['album']) && trim($query['album']) !== '') {
            $album = trim($query['album']);
            if (mb_strlen($album, 'UTF-8') > 200) {
                throw new HttpException(400, 'INVALID_QUERY', 'Album filter must be <= 200 characters');
            }
            $conditions[] = "album = ?{$nocase}";
            $params[] = $album;
        }

        if (($query['favorite'] ?? null) === true) {
            $conditions[] = 'is_favorite = 1';
        } elseif (($query['favorite'] ?? null) === false) {
            $conditions[] = 'is_favorite = 0';
        }

        $whereSql = implode(' AND ', $conditions);

        // Strict allowlist for ORDER BY column and direction
        $sortKey = isset($query['sort']) ? (string) $query['sort'] : 'title';
        $orderDir = isset($query['order']) && strtolower($query['order']) === 'desc' ? 'DESC' : 'ASC';

        if ($sortKey === 'trackNumber') {
            $orderBySql = $orderDir === 'DESC'
                ? "COALESCE(disc_number, 1) DESC, CASE WHEN track_number IS NULL THEN 1 ELSE 0 END ASC, track_number DESC, name{$nocase} DESC, id ASC"
                : "COALESCE(disc_number, 1) ASC, CASE WHEN track_number IS NULL THEN 1 ELSE 0 END ASC, track_number ASC, name{$nocase} ASC, id ASC";
        } else {
            $resolvedKey = isset(self::SORT_COLUMN_MAP[$sortKey]) ? $sortKey : 'title';
            $orderCol = self::SORT_COLUMN_MAP[$resolvedKey] . (isset(self::TEXT_SORT_KEYS[$resolvedKey]) ? $nocase : '');
            $orderBySql = "{$orderCol} {$orderDir}, id ASC";
        }

        $limit = min(max(1, $query['limit'] ?? 200), 1000);
        $offset = max(0, $query['offset'] ?? 0);

        $countStmt = $this->pdo->prepare("SELECT COUNT(*) AS total FROM tracks WHERE {$whereSql}");
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        $listStmt = $this->pdo->prepare(
            "SELECT * FROM tracks WHERE {$whereSql} ORDER BY {$orderBySql} LIMIT ? OFFSET ?"
        );
        $listParams = array_merge($params, [$limit, $offset]);
        $listStmt->execute($listParams);
        $rows = $listStmt->fetchAll();

        $tracks = [];
        foreach ($rows as $row) {
            if (is_array($row)) {
                $tracks[] = self::mapTrackRow($row);
            }
        }

        return [
            'tracks' => $tracks,
            'total' => $total,
            'limit' => $limit,
            'offset' => $offset,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function getTrackById(string $id): array
    {
        if (!DriveService::isValidDriveId($id)) {
            throw new HttpException(400, 'INVALID_TRACK_ID', 'Invalid track ID format');
        }

        $stmt = $this->pdo->prepare('SELECT * FROM tracks WHERE id = ? AND is_available = 1');
        $stmt->execute([$id]);
        $row = $stmt->fetch();

        if (!is_array($row)) {
            throw new HttpException(404, 'TRACK_NOT_FOUND', 'Track not found');
        }

        return self::mapTrackRow($row);
    }

    /**
     * @return array<string, mixed>|null
     */
    public function getRawAvailableTrack(string $id): ?array
    {
        $stmt = $this->pdo->prepare('SELECT * FROM tracks WHERE id = ? AND is_available = 1');
        $stmt->execute([$id]);
        $row = $stmt->fetch();
        return is_array($row) ? $row : null;
    }

    /**
     * @return array<string, mixed>
     */
    public function toggleFavorite(string $id, ?bool $isFavorite = null): array
    {
        $existing = $this->getTrackById($id);
        $nextValue = $isFavorite ?? !((bool) $existing['isFavorite']);
        $now = gmdate('Y-m-d\TH:i:s\Z');

        $stmt = $this->pdo->prepare('UPDATE tracks SET is_favorite = ?, updated_at = ? WHERE id = ?');
        $stmt->execute([$nextValue ? 1 : 0, $now, $id]);

        return $this->getTrackById($id);
    }

    /**
     * @return array<string, mixed>
     */
    public function recordPlay(string $id, int|float|null $durationMs = null): array
    {
        $this->getTrackById($id);
        $now = gmdate('Y-m-d\TH:i:s\Z');

        if ($durationMs !== null) {
            if (!is_finite((float) $durationMs) || $durationMs < 0 || $durationMs > 86_400_000) {
                throw new HttpException(400, 'INVALID_DURATION', 'durationMs must be a valid non-negative number');
            }
        }

        if ($durationMs !== null && $durationMs > 0) {
            $stmt = $this->pdo->prepare(
                'UPDATE tracks
                 SET play_count = play_count + 1,
                     last_played_at = ?,
                     duration_ms = ?,
                     updated_at = ?
                 WHERE id = ?'
            );
            $stmt->execute([$now, (int) round((float) $durationMs), $now, $id]);
        } else {
            $stmt = $this->pdo->prepare(
                'UPDATE tracks
                 SET play_count = play_count + 1,
                     last_played_at = ?,
                     updated_at = ?
                 WHERE id = ?'
            );
            $stmt->execute([$now, $now, $id]);
        }

        $histStmt = $this->pdo->prepare('INSERT INTO play_history (track_id, played_at) VALUES (?, ?)');
        $histStmt->execute([$id, $now]);

        return $this->getTrackById($id);
    }

    /**
     * @return list<array{historyId: int, playedAt: string, track: array<string, mixed>}>
     */
    public function getHistory(int $limitInput = 50, bool $dedupe = true): array
    {
        $limit = min(max(1, $limitInput), 200);

        if ($dedupe) {
            $sql = 'SELECT h.id AS history_id, h.played_at, t.*
                    FROM play_history h
                    INNER JOIN (
                        SELECT track_id, MAX(id) AS max_id
                        FROM play_history
                        GROUP BY track_id
                    ) latest ON h.id = latest.max_id
                    INNER JOIN tracks t ON t.id = h.track_id
                    WHERE t.is_available = 1
                    ORDER BY h.played_at DESC, h.id DESC
                    LIMIT ?';
        } else {
            $sql = 'SELECT h.id AS history_id, h.played_at, t.*
                    FROM play_history h
                    INNER JOIN tracks t ON t.id = h.track_id
                    WHERE t.is_available = 1
                    ORDER BY h.played_at DESC, h.id DESC
                    LIMIT ?';
        }

        $stmt = $this->pdo->prepare($sql);
        $stmt->execute([$limit]);
        $rows = $stmt->fetchAll();

        $items = [];
        foreach ($rows as $row) {
            if (is_array($row)) {
                $items[] = [
                    'historyId' => (int) $row['history_id'],
                    'playedAt' => (string) $row['played_at'],
                    'track' => self::mapTrackRow($row),
                ];
            }
        }

        return $items;
    }

    /**
     * @return array<string, mixed>
     */
    public function getStats(): array
    {
        $trackRow = $this->pdo->query(
            'SELECT
                COUNT(*) AS total_tracks,
                COALESCE(SUM(CASE WHEN is_favorite = 1 THEN 1 ELSE 0 END), 0) AS total_favorites,
                COUNT(DISTINCT LOWER(artist)) AS total_artists,
                COUNT(DISTINCT LOWER(album)) AS total_albums,
                COALESCE(SUM(size_bytes), 0) AS total_size_bytes,
                COALESCE(SUM(COALESCE(duration_ms, 0)), 0) AS total_duration_ms
             FROM tracks
             WHERE is_available = 1'
        )->fetch();

        $totalPlaylists = (int) $this->pdo->query('SELECT COUNT(*) FROM playlists')->fetchColumn();

        return [
            'totalTracks' => is_array($trackRow) ? (int) ($trackRow['total_tracks'] ?? 0) : 0,
            'totalFavorites' => is_array($trackRow) ? (int) ($trackRow['total_favorites'] ?? 0) : 0,
            'totalPlaylists' => $totalPlaylists,
            'totalArtists' => is_array($trackRow) ? (int) ($trackRow['total_artists'] ?? 0) : 0,
            'totalAlbums' => is_array($trackRow) ? (int) ($trackRow['total_albums'] ?? 0) : 0,
            'totalSizeBytes' => is_array($trackRow) ? (int) ($trackRow['total_size_bytes'] ?? 0) : 0,
            'totalDurationMs' => is_array($trackRow) ? (int) ($trackRow['total_duration_ms'] ?? 0) : 0,
            'lastSyncAt' => $this->settings->get('last_sync_at'),
        ];
    }
}
