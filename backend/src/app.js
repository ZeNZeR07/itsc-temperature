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
import { createEventBus } from './core/eventBus.js';
import { systemClock } from './core/clock.js';
import { createDevicesRepo } from './modules/devices/repo.js';
import { createIncidentsService } from './modules/incidents/service.js';
import { createIncidentsRoutes } from './modules/incidents/routes.js';
import { createAnalysisRoutes } from './modules/analysis/routes.js';
import { createAcStatsRoutes } from './modules/analysis/acStats.js';
import { createRulesRoutes } from './modules/rules/routes.js';
import { createNotificationQueue } from './modules/notifier/queue.js';
import { createNotifierRoutes } from './modules/notifier/routes.js';
import { canSend, chatsOf, notifyToOf, sendBlocker } from './modules/notifier/routing.js';

import { createDevicesRoutes } from './modules/devices/routes.js';
import { createRoomArchive } from './modules/devices/archive.js';
import { createDeviceLifecycle } from './modules/devices/lifecycle.js';
import { createCalibrationService } from './modules/calibration/service.js';
import { createCalibrationRoutes } from './modules/calibration/routes.js';
import { createReportsRoutes } from './modules/reports/routes.js';
import { createReadingsRepo } from './modules/readings/repo.js';
import { createReadingsRoutes } from './modules/readings/routes.js';
import { createFloorplanRoutes } from './modules/floorplan/routes.js';
import { createSystemRoutes } from './modules/system/routes.js';
import { createGatewayAdminRoutes, createFirmwareRoutes } from './modules/gatewaycmd/routes.js';
import { createFirmwareStore } from './modules/gatewayfw/store.js';

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const FRONTEND_DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/dist');

export function createApp(opts) {
  return createAppContext(opts).app;
}

// `bus` and `clock` are shared with the runtime so HTTP-driven changes reach realtime listeners.
export function createAppContext({ db, config, logger, bcryptRounds = 12, bus = createEventBus(), clock = systemClock }) {
  const audit = createAuditLog(db);
  const settings = createSettingsRepo(db);
  const users = createUsersRepo(db, { rounds: bcryptRounds });
  const sessions = createSessionsRepo(db);
  const auth = createAuthService({ users, sessions, audit, rounds: bcryptRounds });
  const { requireAuth, requireRole } = createAuthMiddleware({ users, sessions });
  const devices = createDevicesRepo(db, { clock });
  // Not started here: the runtime owns the rule/reminder subscriptions, routes only use transitions.
  const incidents = createIncidentsService({ db, bus, clock, timezone: config.timezone });
  const roomArchive = createRoomArchive({ db, devices, incidents, clock });
  const lifecycle = createDeviceLifecycle({ db, devices, incidents });
  // The queue is a stateless DB wrapper; the sender only exists once the runtime has started.
  const notifierQueue = createNotificationQueue({ db, clock });
  let notifierSender = null;
  let notifierSummary = null;
  const ruleParamsStmt = db.prepare('SELECT params FROM alert_rules WHERE rule_key = ?');
  const ruleParams = (type) => { const r = type ? ruleParamsStmt.get(type) : null; return r ? JSON.parse(r.params) : {}; };
  let runtimeServices = null;
  const readings = createReadingsRepo({ db, settings, clock, timezone: config.timezone });
  const calibration = createCalibrationService({ db, devices, clock, audit });
  const firmware = createFirmwareStore({ dir: path.join(config.dataDir ?? 'data', 'firmware') });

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
  api.use('/settings', createSettingsRoutes({ settings, audit, requireAuth, requireRole }));
  api.use('/users', createUsersRoutes({ users, sessions, audit, requireAuth, requireRole }));
  api.use('/incidents', createIncidentsRoutes({
    incidents, audit, requireAuth, requireRole,
    // can a message of this rule type really be sent? (bot token + a group the rule's destination resolves to; "ไม่ส่ง Telegram" = no)
    telegramConfigured: (type) => canSend(notifyToOf(ruleParams(type), type), chatsOf(settings), config.telegramBotToken),
    // why not: 'rule_none' | 'no_token' | 'no_chat' (the detail page names the one real reason)
    telegramBlocker: (type) => sendBlocker(notifyToOf(ruleParams(type), type), chatsOf(settings), config.telegramBotToken),
  }));
  api.use('/rules', createRulesRoutes({ db, audit, requireAuth, requireRole, settings }));
  // Mounted on /rooms alongside other agents' room routers; Express falls through on unmatched paths.
  api.use('/rooms', createAnalysisRoutes({ db, devices, settings, clock, requireAuth }));
  api.use('/ac-units', createAcStatsRoutes({ db, devices, readings, clock, requireAuth }));
  api.use('/notifier', createNotifierRoutes({
    settings, queue: notifierQueue, config, audit, getSender: () => notifierSender, getSummary: () => notifierSummary, requireAuth, requireRole,
  }));
  api.use(createReadingsRoutes({ readings, requireAuth, requireRole }));
  api.use(createFirmwareRoutes({ firmware }));
  api.use(createGatewayAdminRoutes({
    devices, settings, audit, firmware, config, clock, getCmd: () => runtimeServices?.gatewayCmd ?? null, requireAuth, requireRole,
  }));
  api.use(createDevicesRoutes({ devices, roomArchive, lifecycle, audit, requireAuth, requireRole, mqttUsername: config.mqttUsername }));
  api.use('/calibration', createCalibrationRoutes({ calibration, readings, audit, requireAuth, requireRole }));
  api.use(createReportsRoutes({ readings, devices, audit, requireAuth, requireRole, db, settings, clock, timezone: config.timezone }));
  api.use(createFloorplanRoutes({ devices, audit, config, requireAuth, requireRole }));
  api.use(createSystemRoutes({
    db, audit, settings, config, clock, getRuntime: () => runtimeServices, version: VERSION, requireAuth, requireRole,
  }));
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
  return { app, services: { audit, settings, users, sessions, auth, requireAuth, requireRole, devices, incidents, bus, clock, calibration,
      attachNotifier: ({ sender, summary }) => { notifierSender = sender; notifierSummary = summary ?? null; },
      attachRuntime: (rt) => { runtimeServices = rt; } } };
}
