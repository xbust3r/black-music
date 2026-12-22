import { Router } from 'express';
import { AppError, asyncHandler } from '../middleware/error.js';
import { isValidFolderId, type DriveService } from '../services/drive.js';
import type { SettingsService } from '../services/settings.js';
import type { SyncService } from '../services/sync.js';

export function createDriveRouter(
  drive: DriveService,
  settings: SettingsService,
  sync: SyncService
): Router {
  const router = Router();

  router.get(
    '/folders',
    asyncHandler(async (req, res) => {
      const rawParentId = typeof req.query.parentId === 'string' ? req.query.parentId.trim() : '';
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const pageToken = typeof req.query.pageToken === 'string' ? req.query.pageToken : undefined;
      const parentId = rawParentId !== '' ? rawParentId : undefined;

      const result = await drive.listFolders({ parentId, q, pageToken });
      res.json(result);
    })
  );

  router.post(
    '/folder',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as { folderId?: unknown; folderName?: unknown };
      if (typeof body.folderId !== 'string' || !isValidFolderId(body.folderId.trim())) {
        throw new AppError(400, 'INVALID_FOLDER_ID', 'Invalid Google Drive folderId');
      }
      if (typeof body.folderName !== 'string') {
        throw new AppError(400, 'INVALID_FOLDER_NAME', 'folderName must be a string');
      }

      const folderId = body.folderId.trim();
      const folderName = body.folderName.trim();
      if (!folderName || folderName.length > 255) {
        throw new AppError(
          400,
          'INVALID_FOLDER_NAME',
          'folderName must be between 1 and 255 characters'
        );
      }

      settings.set('selected_folder_id', folderId);
      settings.set('selected_folder_name', folderName);

      res.json({
        selectedFolder: {
          id: folderId,
          name: folderName,
        },
      });
    })
  );

  router.post(
    '/sync',
    asyncHandler(async (_req, res) => {
      const status = sync.startSync();
      res.status(202).json(status);
    })
  );

  router.get('/sync/status', (_req, res) => {
    res.json(sync.getStatus());
  });

  return router;
}
