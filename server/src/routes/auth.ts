import { Router } from 'express';
import type { AppConfig } from '../config.js';
import { AppError, asyncHandler } from '../middleware/error.js';
import type { OAuthService } from '../services/oauth.js';

export function createAuthRouter(config: AppConfig, oauth: OAuthService): Router {
  const router = Router();

  router.get('/status', (_req, res) => {
    res.json(oauth.getStatus());
  });

  router.post(
    '/config',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as { clientId?: unknown; clientSecret?: unknown };
      const status = oauth.saveConfig(body.clientId, body.clientSecret);
      res.json(status);
    })
  );

  router.get('/url', (_req, res) => {
    const url = oauth.generateAuthUrl();
    res.json({ url });
  });

  router.get(
    '/callback',
    asyncHandler(async (req, res) => {
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const oauthError = typeof req.query.error === 'string' ? req.query.error : '';

      // Always validate and immediately consume single-use state first (400 if invalid/expired/replayed)
      const codeVerifier = oauth.consumeState(state);

      if (oauthError) {
        const redirectUrl = `${config.clientOrigin}/settings?auth=error&reason=access_denied`;
        res.redirect(302, redirectUrl);
        return;
      }

      if (!code || code.length > 2048) {
        throw new AppError(400, 'MISSING_OAUTH_CODE', 'Missing or invalid OAuth authorization code');
      }

      try {
        await oauth.exchangeCode(code, codeVerifier);
        res.redirect(302, `${config.clientOrigin}/settings?auth=success`);
      } catch {
        res.redirect(302, `${config.clientOrigin}/settings?auth=error&reason=exchange_failed`);
      }
    })
  );

  router.post(
    '/logout',
    asyncHandler(async (req, res) => {
      const body = (req.body ?? {}) as { clearCredentials?: unknown };
      const clearCredentials = body.clearCredentials === true;
      const status = await oauth.logout(clearCredentials);
      res.json(status);
    })
  );

  return router;
}
