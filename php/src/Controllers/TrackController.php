<?php
declare(strict_types=1);

namespace BlackMusic\Controllers;

use BlackMusic\Http\HttpException;
use BlackMusic\Http\Request;
use BlackMusic\Http\Response;
use BlackMusic\Services\LibraryService;

final class TrackController
{
    public function __construct(
        private readonly LibraryService $library,
    ) {}

    public function list(Request $request): Response
    {
        $limitParam = $request->queryParam('limit');
        $offsetParam = $request->queryParam('offset');

        $limit = null;
        if ($limitParam !== null && trim($limitParam) !== '') {
            if (!is_numeric($limitParam) || (int) $limitParam < 1) {
                throw new HttpException(400, 'INVALID_QUERY', 'limit must be a positive integer');
            }
            $limit = (int) $limitParam;
        }

        $offset = null;
        if ($offsetParam !== null && trim($offsetParam) !== '') {
            if (!is_numeric($offsetParam) || (int) $offsetParam < 0) {
                throw new HttpException(400, 'INVALID_QUERY', 'offset must be a non-negative integer');
            }
            $offset = (int) $offsetParam;
        }

        $favParam = $request->queryParam('favorite');
        $favorite = match ($favParam) {
            'true', '1' => true,
            'false', '0' => false,
            default => null,
        };

        $result = $this->library->listTracks([
            'q' => $request->queryParam('q'),
            'artist' => $request->queryParam('artist'),
            'album' => $request->queryParam('album'),
            'favorite' => $favorite,
            'sort' => $request->queryParam('sort'),
            'order' => $request->queryParam('order'),
            'limit' => $limit,
            'offset' => $offset,
        ]);

        return Response::json($result);
    }

    /**
     * @param array<string, string> $params
     */
    public function get(Request $request, array $params): Response
    {
        $track = $this->library->getTrackById($params['id'] ?? '');
        return Response::json($track);
    }

    /**
     * @param array<string, string> $params
     */
    public function favorite(Request $request, array $params): Response
    {
        $body = $request->json();
        $isFavorite = null;
        if (array_key_exists('isFavorite', $body)) {
            if (!is_bool($body['isFavorite'])) {
                throw new HttpException(400, 'INVALID_BODY', 'isFavorite must be a boolean');
            }
            $isFavorite = $body['isFavorite'];
        }

        $track = $this->library->toggleFavorite($params['id'] ?? '', $isFavorite);
        return Response::json($track);
    }

    /**
     * @param array<string, string> $params
     */
    public function play(Request $request, array $params): Response
    {
        $body = $request->json();
        $durationMs = null;
        if (array_key_exists('durationMs', $body) && $body['durationMs'] !== null) {
            if (!is_int($body['durationMs']) && !is_float($body['durationMs'])) {
                throw new HttpException(400, 'INVALID_BODY', 'durationMs must be a number');
            }
            $durationMs = $body['durationMs'];
        }

        $track = $this->library->recordPlay($params['id'] ?? '', $durationMs);
        return Response::json($track);
    }

    public function stats(Request $request): Response
    {
        return Response::json($this->library->getStats());
    }
}
