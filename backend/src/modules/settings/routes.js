import { Router } from 'express';

export function createSettingsRoutes({ settings }) {
  const router = Router();
  router.get('/public', (req, res) => res.json(settings.getPublic()));
  return router;
}
