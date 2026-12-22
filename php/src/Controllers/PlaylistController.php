<?php
declare(strict_types=1);

namespace BlackMusic\Controllers;

use BlackMusic\Http\Request;
use BlackMusic\Http\Response;
use BlackMusic\Services\PlaylistService;

final class PlaylistController
{
    public function __construct(
        private readonly PlaylistService $playlists,
    ) {}

    public function list(Request $request): Response
    {
        return Response::json(['playlists' => $this->playlists->listPlaylists()]);
    }

    /**
     * @param array<string, string> $params
     */
    public function get(Request $request, array $params): Response
    {
        return Response::json($this->playlists->getPlaylistDetail($params['id'] ?? ''));
    }

    public function create(Request $request): Response
    {
        $body = $request->json();
        $created = $this->playlists->createPlaylist(
            $body['name'] ?? null,
            $body['description'] ?? null,
            $body['coverColor'] ?? null
        );
        return Response::json($created, 201);
    }

    /**
     * @param array<string, string> $params
     */
    public function update(Request $request, array $params): Response
    {
        $body = $request->json();
        $updated = $this->playlists->updatePlaylist($params['id'] ?? '', $body);
        return Response::json($updated);
    }

    /**
     * @param array<string, string> $params
     */
    public function delete(Request $request, array $params): Response
    {
        $id = $params['id'] ?? '';
        $this->playlists->deletePlaylist($id);
        return Response::json(['deleted' => true, 'id' => $id]);
    }

    /**
     * @param array<string, string> $params
     */
    public function addTrack(Request $request, array $params): Response
    {
        $body = $request->json();
        $detail = $this->playlists->addTrackToPlaylist($params['id'] ?? '', $body['trackId'] ?? null);
        return Response::json($detail, 201);
    }

    /**
     * @param array<string, string> $params
     */
    public function removeTrack(Request $request, array $params): Response
    {
        $detail = $this->playlists->removeTrackFromPlaylist($params['id'] ?? '', $params['trackId'] ?? '');
        return Response::json($detail);
    }
}
