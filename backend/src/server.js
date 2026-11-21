import { pathToFileURL } from 'node:url';
import { loadConfig } from './core/config.js';
import { createLogger } from './core/logger.js';
import { openDb, runMigrations } from './core/db.js';
import http from 'node:http';
import { createAppContext } from './app.js';
import { createEventBus } from './core/eventBus.js';
import { systemClock } from './core/clock.js';
import { attachSocket } from './modules/realtime/socket.js';
import { startRuntime } from './runtime.js';
import { createUsersRepo } from './modules/auth/users.js';

export async function startServer(env = process.env, { logger } = {}) {
  const config = loadConfig(env);
  logger ??= createLogger(config);

  const db = openDb(config.dbPath);
  const migrated = runMigrations(db);
  if (migrated.length) logger.info({ migrated }, 'migrations applied');

  if (createUsersRepo(db).count() === 0) {
    logger.warn('No users exist yet: every login-protected endpoint will answer 401. Run `npm run create-admin -w backend -- --username <name>` to create the first admin.');
  }

  const bus = createEventBus();
  const { app, services } = createAppContext({ db, config, logger, bus, clock: systemClock });
  // old empty calibration sessions (never finished) are discarded at start; later on this runs before each calibration read/start
  const cleaned = services.calibration.cleanup();
  if (cleaned) logger.info({ cleaned }, 'calibration: empty stale sessions discarded');
  const server = await new Promise((resolve, reject) => {
    const s = http.createServer(app);
    s.once('error', reject);
    s.listen(config.port, () => resolve(s));
  });
  const port = server.address().port;
  logger.info({ port }, 'server listening');

  const io = attachSocket(server, { sessions: services.sessions, users: services.users, bus, publicBaseUrl: config.publicBaseUrl });
  const runtime = await startRuntime({ db, config, logger, bus, clock: systemClock, io });
  services.attachNotifier(runtime.services.notifier);
  services.attachRuntime(runtime.services);

  return {
    port,
    async close() {
      await runtime.stop();
      await new Promise((resolve) => io.close(() => resolve()));
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
      db.close();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const srv = await startServer();
  const shutdown = () => srv.close().then(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
