<?php
declare(strict_types=1);

namespace BlackMusic\Services;

use BlackMusic\Db\Dialect;
use BlackMusic\Http\HttpException;
use PDO;

final class PlaylistService
{
    private const PLAYLIST_ID_REGEX = '/^[a-zA-Z0-9_-]{8,64}$/';
    private const HEX_COLOR_REGEX = '/^#[0-9a-fA-F]{6}$/';
    private const DEFAULT_COVER_COLOR = '#1DB954';

    public function __construct(
        private readonly PDO $pdo,
    ) {}

    /**
     * @return list<array<string, mixed>>
     */
    public function listPlaylists(): array
    {
        $nocase = Dialect::collateNocase($this->pdo);
        $rows = $this->pdo->query(
            "SELECT
                p.id, p.name, p.description, p.cover_color, p.created_at, p.updated_at,
                COUNT(t.id) AS track_count,
                COALESCE(SUM(COALESCE(t.duration_ms, 0)), 0) AS total_duration_ms
             FROM playlists p
             LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
             LEFT JOIN tracks t ON t.id = pt.track_id AND t.is_available = 1
             GROUP BY p.id, p.name, p.description, p.cover_color, p.created_at, p.updated_at
             ORDER BY p.updated_at DESC, p.name{$nocase} ASC"
        )->fetchAll();

        $out = [];
        foreach ($rows as $row) {
            if (is_array($row)) {
                $out[] = self::mapPlaylistRow($row);
            }
        }
        return $out;
    }

    /**
     * @return array<string, mixed>
     */
    public function getPlaylistDetail(string $id): array
    {
        $summary = $this->getPlaylistSummary($id);

        $stmt = $this->pdo->prepare(
            'SELECT pt.position, pt.added_at, t.*
             FROM playlist_tracks pt
             INNER JOIN tracks t ON t.id = pt.track_id
             WHERE pt.playlist_id = ? AND t.is_available = 1
             ORDER BY pt.position ASC, pt.added_at ASC'
        );
        $stmt->execute([$id]);
        $rows = $stmt->fetchAll();

        $tracks = [];
        foreach ($rows as $row) {
            if (is_array($row)) {
                $tracks[] = [
                    'position' => (int) $row['position'],
                    'addedAt' => (string) $row['added_at'],
                    'track' => LibraryService::mapTrackRow($row),
                ];
            }
        }

        $summary['tracks'] = $tracks;
        return $summary;
    }

    /**
     * @return array<string, mixed>
     */
    public function createPlaylist(mixed $nameInput, mixed $descriptionInput = null, mixed $coverColorInput = null): array
    {
        $name = $this->validateName($nameInput);
        $description = $this->validateDescription($descriptionInput);
        $coverColor = $this->validateCoverColor($coverColorInput);
        $id = self::uuidV4();
        $now = gmdate('Y-m-d\TH:i:s\Z');

        $stmt = $this->pdo->prepare(
            'INSERT INTO playlists (id, name, description, cover_color, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)'
        );
        $stmt->execute([$id, $name, $description, $coverColor, $now, $now]);

        return $this->getPlaylistSummary($id);
    }

    /**
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    public function updatePlaylist(string $id, array $input): array
    {
        $existing = $this->getPlaylistSummary($id);

        $name = array_key_exists('name', $input) ? $this->validateName($input['name']) : (string) $existing['name'];
        $description = array_key_exists('description', $input)
            ? $this->validateDescription($input['description'])
            : (string) $existing['description'];
        $coverColor = array_key_exists('coverColor', $input)
            ? $this->validateCoverColor($input['coverColor'])
            : (string) $existing['coverColor'];

        $now = gmdate('Y-m-d\TH:i:s\Z');
        $stmt = $this->pdo->prepare(
            'UPDATE playlists
             SET name = ?, description = ?, cover_color = ?, updated_at = ?
             WHERE id = ?'
        );
        $stmt->execute([$name, $description, $coverColor, $now, $id]);

        return $this->getPlaylistSummary($id);
    }

    public function deletePlaylist(string $id): void
    {
        $this->assertValidPlaylistId($id);
        $stmt = $this->pdo->prepare('DELETE FROM playlists WHERE id = ?');
        $stmt->execute([$id]);
        if ($stmt->rowCount() === 0) {
            throw new HttpException(404, 'PLAYLIST_NOT_FOUND', 'Playlist not found');
        }
    }

    /**
     * @return array<string, mixed>
     */
    public function addTrackToPlaylist(string $playlistId, mixed $trackIdInput): array
    {
        $this->getPlaylistSummary($playlistId);

        if (!is_string($trackIdInput) || !DriveService::isValidDriveId($trackIdInput)) {
            throw new HttpException(400, 'INVALID_TRACK_ID', 'Invalid trackId');
        }
        $trackId = $trackIdInput;

        $trackStmt = $this->pdo->prepare('SELECT id FROM tracks WHERE id = ? AND is_available = 1');
        $trackStmt->execute([$trackId]);
        if ($trackStmt->fetchColumn() === false) {
            throw new HttpException(404, 'TRACK_NOT_FOUND', 'Track not found');
        }

        $existsStmt = $this->pdo->prepare(
            'SELECT 1 FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?'
        );
        $existsStmt->execute([$playlistId, $trackId]);
        if ($existsStmt->fetchColumn() === false) {
            $posStmt = $this->pdo->prepare(
                'SELECT COALESCE(MAX(position), -1) + 1 FROM playlist_tracks WHERE playlist_id = ?'
            );
            $posStmt->execute([$playlistId]);
            $nextPos = (int) $posStmt->fetchColumn();
            $now = gmdate('Y-m-d\TH:i:s\Z');

            $insertStmt = $this->pdo->prepare(
                'INSERT INTO playlist_tracks (playlist_id, track_id, position, added_at)
                 VALUES (?, ?, ?, ?)'
            );
            $insertStmt->execute([$playlistId, $trackId, $nextPos, $now]);

            $updStmt = $this->pdo->prepare('UPDATE playlists SET updated_at = ? WHERE id = ?');
            $updStmt->execute([$now, $playlistId]);
        }

        return $this->getPlaylistDetail($playlistId);
    }

    /**
     * @return array<string, mixed>
     */
    public function removeTrackFromPlaylist(string $playlistId, string $trackId): array
    {
        $this->getPlaylistSummary($playlistId);
        if (!DriveService::isValidDriveId($trackId)) {
            throw new HttpException(400, 'INVALID_TRACK_ID', 'Invalid trackId');
        }

        $this->pdo->beginTransaction();
        try {
            $delStmt = $this->pdo->prepare(
                'DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?'
            );
            $delStmt->execute([$playlistId, $trackId]);

            $remStmt = $this->pdo->prepare(
                'SELECT track_id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC, added_at ASC'
            );
            $remStmt->execute([$playlistId]);
            $remaining = $remStmt->fetchAll();

            $updatePosStmt = $this->pdo->prepare(
                'UPDATE playlist_tracks SET position = ? WHERE playlist_id = ? AND track_id = ?'
            );
            foreach ($remaining as $index => $row) {
                $updatePosStmt->execute([$index, $playlistId, (string) $row['track_id']]);
            }

            $now = gmdate('Y-m-d\TH:i:s\Z');
            $updStmt = $this->pdo->prepare('UPDATE playlists SET updated_at = ? WHERE id = ?');
            $updStmt->execute([$now, $playlistId]);

            $this->pdo->commit();
        } catch (\Throwable $e) {
            if ($this->pdo->inTransaction()) {
                $this->pdo->rollBack();
            }
            throw $e;
        }

        return $this->getPlaylistDetail($playlistId);
    }

    /**
     * @return array<string, mixed>
     */
    private function getPlaylistSummary(string $id): array
    {
        $this->assertValidPlaylistId($id);
        $stmt = $this->pdo->prepare(
            'SELECT
                p.id, p.name, p.description, p.cover_color, p.created_at, p.updated_at,
                COUNT(t.id) AS track_count,
                COALESCE(SUM(COALESCE(t.duration_ms, 0)), 0) AS total_duration_ms
             FROM playlists p
             LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
             LEFT JOIN tracks t ON t.id = pt.track_id AND t.is_available = 1
             WHERE p.id = ?
             GROUP BY p.id, p.name, p.description, p.cover_color, p.created_at, p.updated_at'
        );
        $stmt->execute([$id]);
        $row = $stmt->fetch();

        if (!is_array($row)) {
            throw new HttpException(404, 'PLAYLIST_NOT_FOUND', 'Playlist not found');
        }

        return self::mapPlaylistRow($row);
    }

    private function assertValidPlaylistId(string $id): void
    {
        if (preg_match(self::PLAYLIST_ID_REGEX, $id) !== 1) {
            throw new HttpException(400, 'INVALID_PLAYLIST_ID', 'Invalid playlist ID');
        }
    }

    private function validateName(mixed $name): string
    {
        if (!is_string($name)) {
            throw new HttpException(400, 'INVALID_PLAYLIST', 'Playlist name must be a string');
        }
        $trimmed = trim($name);
        $len = mb_strlen($trimmed, 'UTF-8');
        if ($len === 0 || $len > 120) {
            throw new HttpException(400, 'INVALID_PLAYLIST', 'Playlist name must be 1 to 120 characters');
        }
        return $trimmed;
    }

    private function validateDescription(mixed $description): string
    {
        if ($description === null) {
            return '';
        }
        if (!is_string($description)) {
            throw new HttpException(400, 'INVALID_PLAYLIST', 'Playlist description must be a string');
        }
        $trimmed = trim($description);
        if (mb_strlen($trimmed, 'UTF-8') > 500) {
            throw new HttpException(400, 'INVALID_PLAYLIST', 'Playlist description must be <= 500 characters');
        }
        return $trimmed;
    }

    private function validateCoverColor(mixed $coverColor): string
    {
        if ($coverColor === null || $coverColor === '') {
            return self::DEFAULT_COVER_COLOR;
        }
        if (!is_string($coverColor) || preg_match(self::HEX_COLOR_REGEX, trim($coverColor)) !== 1) {
            throw new HttpException(400, 'INVALID_PLAYLIST', 'coverColor must be a valid 6-digit hex color (e.g. #1DB954)');
        }
        return trim($coverColor);
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    private static function mapPlaylistRow(array $row): array
    {
        return [
            'id' => (string) $row['id'],
            'name' => (string) $row['name'],
            'description' => (string) $row['description'],
            'coverColor' => (string) $row['cover_color'],
            'trackCount' => (int) ($row['track_count'] ?? 0),
            'totalDurationMs' => (int) ($row['total_duration_ms'] ?? 0),
            'createdAt' => (string) $row['created_at'],
            'updatedAt' => (string) $row['updated_at'],
        ];
    }

    public static function uuidV4(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($bytes), 4));
    }
}
