import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { validate } from '../../core/http.js';

const loginBody = z.strictObject({
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(200),
});

export function createAuthRoutes({ auth, requireAuth, config }) {
  const router = Router();
  const cookieOpts = { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, path: '/' };

  const loginLimiter = rateLimit({
    windowMs: 60_000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'rate_limited' }),
  });

  router.post('/login', loginLimiter, validate({ body: loginBody }), async (req, res) => {
    const { username, password } = req.valid.body;
    const result = await auth.login(username, password, req.ip ?? null);
    if (!result.ok) return res.status(401).json({ error: 'invalid_credentials' });
    res.cookie('sid', result.sessionId, { ...cookieOpts, maxAge: auth.sessionTtlMs });
    res.json({ user: result.user });
  });

  router.post('/logout', requireAuth, (req, res) => {
    auth.logout(req.sessionId);
    res.clearCookie('sid', cookieOpts);
    res.status(204).end();
  });

  router.get('/me', requireAuth, (req, res) => res.json({ user: req.user }));

  return router;
}
