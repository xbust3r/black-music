import { Router } from 'express';
import { AppError, asyncHandler } from '../middleware/error.js';
import type { LibraryService } from '../services/library.js';

export function createTracksRouter(library: LibraryService): Router {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const artist = typeof req.query.artist === 'string' ? req.query.artist : undefined;
      const album = typeof req.query.album === 'string' ? req.query.album : undefined;
      const favoriteParam = typeof req.query.favorite === 'string' ? req.query.favorite : undefined;
      const sort = typeof req.query.sort === 'string' ? req.query.sort : undefined;
      const order = typeof req.query.order === 'string' ? req.query.order : undefined;

      const limit =
        typeof req.query.limit === 'string' && req.query.limit.trim() !== ''
          ? Number(req.query.limit)
          : undefined;
      const offset =
        typeof req.query.offset === 'string' && req.query.offset.trim() !== ''
          ? Number(req.query.offset)
          : undefined;

      if (limit !== undefined && (!Number.isFinite(limit) || limit < 1)) {
        throw new AppError(400, 'INVALID_QUERY', 'limit must be a positive integer');
      }
      if (offset !== undefined && (!Number.isFinite(offset) || offset < 0)) {
        throw new AppError(400, 'INVALID_QUERY', 'offset must be a non-negative integer');
      }

      const favorite =
        favoriteParam === 'true' || favoriteParam === '1'
          ? true
          : favoriteParam === 'false' || favoriteParam === '0'
            ? false
            : undefined;

      const result = library.listTracks({
        q,
        artist,
        album,
        favorite,
        sort,
        order,
        limit,
        offset,
      });

      res.json(result);
    })
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const track = library.getTrackById(req.params.id);
      res.json(track);
    })
  );

  router.post(
    '/:id/favorite',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as { isFavorite?: unknown };
      if (body.isFavorite !== undefined && typeof body.isFavorite !== 'boolean') {
        throw new AppError(400, 'INVALID_BODY', 'isFavorite must be a boolean');
      }
      const track = library.toggleFavorite(req.params.id, body.isFavorite);
      res.json(track);
    })
  );

  router.post(
    '/:id/play',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as { durationMs?: unknown };
      if (body.durationMs !== undefined && typeof body.durationMs !== 'number') {
        throw new AppError(400, 'INVALID_BODY', 'durationMs must be a number');
      }
      const track = library.recordPlay(req.params.id, body.durationMs);
      res.json(track);
    })
  );

  return router;
}
