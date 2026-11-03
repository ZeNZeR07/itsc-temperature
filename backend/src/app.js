import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireOrigin, notFound, createErrorHandler } from './core/http.js';
import { createUsersRepo } from './modules/auth/users.js';
import { createSessionsRepo } from './modules/auth/sessions.js';
import { createAuthService } from './modules/auth/service.js';
import { createAuthMiddleware } from './modules/auth/middleware.js';
import { createAuthRoutes } from './modules/auth/routes.js';
import { createUsersRoutes } from './modules/users/routes.js';
import { createSettingsRepo } from './modules/settings/repo.js';
import { createSettingsRoutes } from './modules/settings/routes.js';
import { createAuditLog } from './modules/audit/log.js';

const FRONTEND_DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/dist');

export function createApp(opts) {
  return createAppContext(opts).app;
}

export function createAppContext({ db, config, logger, bcryptRounds = 12 }) {
  const audit = createAuditLog(db);
  const settings = createSettingsRepo(db);
  const users = createUsersRepo(db, { rounds: bcryptRounds });
  const sessions = createSessionsRepo(db);
  const auth = createAuthService({ users, sessions, audit, rounds: bcryptRounds });
  const { requireAuth, requireRole } = createAuthMiddleware({ users, sessions });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind Nginx

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'same-origin');
    next();
  });

  const api = express.Router();
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(requireOrigin(config.publicBaseUrl));
  api.use(express.json({ limit: '100kb' }));
  api.use(cookieParser());

  api.get('/health', (req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok', db: true, uptimeS: Math.round(process.uptime()) });
  });
  api.use('/auth', createAuthRoutes({ auth, requireAuth, config }));
  api.use('/settings', createSettingsRoutes({ settings }));
  api.use('/users', createUsersRoutes({ users, sessions, audit, requireAuth, requireRole }));
  api.use(notFound);

  app.use('/api', api);

  if (config.nodeEnv === 'production' && fs.existsSync(FRONTEND_DIST)) {
    app.use(express.static(FRONTEND_DIST));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      res.sendFile(path.join(FRONTEND_DIST, 'index.html'));
    });
  }

  app.use(createErrorHandler(logger));
  return { app, services: { audit, settings, users, sessions, auth, requireAuth, requireRole } };
}
