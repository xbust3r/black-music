import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import express, { type Express } from 'express';
import { loadConfig, type AppConfig, type AppConfigOverrides } from './config.js';
import { openDatabase } from './db/database.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import {
  corsAndFetchSiteMiddleware,
  hostValidationMiddleware,
  jsonContentTypeMiddleware,
  securityHeadersMiddleware,
} from './middleware/security.js';
import { createAuthRouter } from './routes/auth.js';
import { createDriveRouter } from './routes/drive.js';
import { createHealthRouter } from './routes/health.js';
import { createHistoryRouter } from './routes/history.js';
import { createPlaylistsRouter } from './routes/playlists.js';
import { createStreamRouter } from './routes/stream.js';
import { createTracksRouter } from './routes/tracks.js';
import { CryptoService } from './services/crypto.js';
import { DriveService } from './services/drive.js';
import { LibraryService } from './services/library.js';
import { OAuthService } from './services/oauth.js';
import { PlaylistsService } from './services/playlists.js';
import { SettingsService } from './services/settings.js';
import { SyncService } from './services/sync.js';

export interface AppInstance {
  app: Express;
  config: AppConfig;
  db: DatabaseSync;
  crypto: CryptoService;
  settings: SettingsService;
  oauth: OAuthService;
  drive: DriveService;
  sync: SyncService;
  library: LibraryService;
  playlists: PlaylistsService;
  close: () => void;
}

export function createApp(overrides: AppConfigOverrides = {}): AppInstance {
  const config = loadConfig(overrides);
  const db = openDatabase(config.dataDir);
  const cryptoService = new CryptoService({
    dataDir: config.dataDir,
    envEncryptionKey: config.appEncryptionKey,
  });
  const settings = new SettingsService(db, cryptoService);
  const oauth = new OAuthService(config, settings);
  const drive = new DriveService(oauth);
  const sync = new SyncService(db, drive, settings);
  const library = new LibraryService(db, settings);
  const playlists = new PlaylistsService(db);

  const app = express();
  app.disable('x-powered-by');

  // Security middleware pipeline
  app.use(hostValidationMiddleware(config.port));
  app.use(securityHeadersMiddleware);
  app.use(corsAndFetchSiteMiddleware(config.port));
  app.use('/api', jsonContentTypeMiddleware);
  app.use(express.json({ limit: '100kb' }));

  // API routes
  app.use('/api/health', createHealthRouter());
  app.use('/api/auth', createAuthRouter(config, oauth));
  app.use('/api/drive', createDriveRouter(drive, settings, sync));
  app.use('/api/tracks', createTracksRouter(library));
  app.use('/api/stream', createStreamRouter(library, drive));
  app.use('/api/playlists', createPlaylistsRouter(playlists));
  app.use('/api/history', createHistoryRouter(library));
  app.get('/api/library/stats', (_req, res) => {
    res.json(library.getStats());
  });

  // Unknown API routes return clean JSON 404
  app.use('/api', notFoundHandler);

  // Serve compiled SPA in production (or whenever client/dist exists)
  const indexHtmlPath = path.join(config.clientDistDir, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    app.use(express.static(config.clientDistDir, { index: false }));
    app.get('*', (_req, res) => {
      res.sendFile(indexHtmlPath);
    });
  } else {
    app.use(notFoundHandler);
  }

  // Global sanitized JSON error handler
  app.use(errorHandler);

  const close = () => {
    db.close();
  };

  return {
    app,
    config,
    db,
    crypto: cryptoService,
    settings,
    oauth,
    drive,
    sync,
    library,
    playlists,
    close,
  };
}
