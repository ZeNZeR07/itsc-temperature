import { pathToFileURL } from 'node:url';
import { loadConfig } from './core/config.js';
import { createLogger } from './core/logger.js';
import { openDb, runMigrations } from './core/db.js';
import { createApp } from './app.js';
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

  const app = createApp({ db, config, logger });
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(config.port, () => resolve(s));
    s.once('error', reject);
  });
  const port = server.address().port;
  logger.info({ port }, 'server listening');

  return {
    port,
    async close() {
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
