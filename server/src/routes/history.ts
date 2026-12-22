import { Router } from 'express';
import { AppError, asyncHandler } from '../middleware/error.js';
import type { LibraryService } from '../services/library.js';

export function createHistoryRouter(library: LibraryService): Router {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const limitParam =
        typeof req.query.limit === 'string' && req.query.limit.trim() !== ''
          ? Number(req.query.limit)
          : 50;

      if (!Number.isFinite(limitParam) || limitParam < 1) {
        throw new AppError(400, 'INVALID_QUERY', 'limit must be a positive integer');
      }

      const dedupeParam = typeof req.query.dedupe === 'string' ? req.query.dedupe : 'true';
      const dedupe = dedupeParam !== 'false' && dedupeParam !== '0';

      const items = library.getHistory(limitParam, dedupe);
      res.json({ items });
    })
  );

  return router;
}
