import { Router } from 'express';
import { asyncHandler } from '../middleware/error.js';
import type { PlaylistsService } from '../services/playlists.js';

export function createPlaylistsRouter(playlists: PlaylistsService): Router {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      res.json({ playlists: playlists.listPlaylists() });
    })
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      res.json(playlists.getPlaylistDetail(req.params.id));
    })
  );

  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as {
        name?: unknown;
        description?: unknown;
        coverColor?: unknown;
      };
      const created = playlists.createPlaylist({
        name: body.name,
        description: body.description,
        coverColor: body.coverColor,
      });
      res.status(201).json(created);
    })
  );

  router.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as {
        name?: unknown;
        description?: unknown;
        coverColor?: unknown;
      };
      const updated = playlists.updatePlaylist(req.params.id, {
        name: body.name,
        description: body.description,
        coverColor: body.coverColor,
      });
      res.json(updated);
    })
  );

  router.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      playlists.deletePlaylist(req.params.id);
      res.json({ deleted: true, id: req.params.id });
    })
  );

  router.post(
    '/:id/tracks',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as { trackId?: unknown };
      const detail = playlists.addTrackToPlaylist(req.params.id, body.trackId);
      res.status(201).json(detail);
    })
  );

  router.delete(
    '/:id/tracks/:trackId',
    asyncHandler(async (req, res) => {
      const detail = playlists.removeTrackFromPlaylist(req.params.id, req.params.trackId);
      res.json(detail);
    })
  );

  return router;
}
