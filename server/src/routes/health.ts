import { Router } from 'express';

export function createHealthRouter(): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'black-music',
      version: '1.0.0',
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
