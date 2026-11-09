import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { request } from '@playwright/test';
import { ACCOUNTS, BASE_URL, STATE_DIR } from './support.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, 'e2e', '.tmp');
const PORT = 3999;
const MQTT_PORT = 1884;
// The e2e broker runs with username/password + ACL on (the same code path as production). Fixed test-only credentials.
const MQTT_BACKEND = { user: 'e2e_backend', password: 'e2e-backend-mqtt-pass' };
const SIM_GW_PASSWORD = 'e2e-sim-gw-mqtt-pass';
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const imp = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const children = [];
function start(name, cmd, args, env = {}) {
  const child = spawn(cmd, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32' && cmd.endsWith('.cmd'),
  });
  child.stdout.on('data', (d) => process.env.E2E_VERBOSE && process.stdout.write(`[${name}] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[${name}] ${d}`));
  children.push(child);
  return child;
}

async function waitFor(fn, what, timeoutMs = 60_000) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeoutMs) {
    try {
      if (await fn()) return;
    } catch (err) {
      last = err;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`timed out waiting for ${what}${last ? `: ${last.message}` : ''}`);
}

function killAll() {
  for (const c of children) {
    if (c.exitCode !== null || !c.pid) continue;
    if (process.platform === 'win32') {
      try { execFileSync('taskkill', ['/pid', String(c.pid), '/t', '/f'], { stdio: 'ignore' }); } catch { /* already gone */ }
    } else {
      c.kill('SIGTERM');
    }
  }
}

async function seed(dbPath) {
  const { openDb, runMigrations } = await imp('backend/src/core/db.js');
  const { createUsersRepo } = await imp('backend/src/modules/auth/users.js');
  const { createDevicesRepo } = await imp('backend/src/modules/devices/repo.js');
  const { createIncidentsService } = await imp('backend/src/modules/incidents/service.js');
  const { createEventBus } = await imp('backend/src/core/eventBus.js');
  const { systemClock } = await imp('backend/src/core/clock.js');

  const db = openDb(dbPath);
  try {
    runMigrations(db);
    const users = createUsersRepo(db);
    for (const a of Object.values(ACCOUNTS)) {
      await users.create({ username: a.username, displayName: a.username, password: a.password, role: a.role });
    }

    // Bind the 3 simulator sensors to room 1 (seeded by the migration) along its centre line.
    const devices = createDevicesRepo(db, { clock: systemClock });
    const gw = devices.touchGateway('sim_gw');
    devices.setGatewayMqttPassword(gw.id, SIM_GW_PASSWORD);
    const macs = ['a4c1384167e1', 'a4c138000202', 'a4c138000003'];
    const xs = [6, 12, 18];
    const sensors = macs.map((mac, i) => {
      const s = devices.ensureSensor({ mac, gatewayId: gw.id, label: `MI_${mac.toUpperCase()}` });
      return devices.updateSensor(s.id, { name: `เซนเซอร์ ${i + 1}`, roomId: 1, x_m: xs[i], y_m: 3.155, state: 'active' });
    });

    // An open incident written straight through the service (not via an endpoint).
    const incidents = createIncidentsService({ db, bus: createEventBus(), clock: systemClock });
    incidents.onSignal({
      ruleKey: 'temp_out_of_range', targetKind: 'sensor', targetId: sensors[2].id, signal: 'trigger', value: 31.2, detail: {},
    });
    return db.prepare("SELECT id FROM incidents WHERE state = 'open' ORDER BY id DESC LIMIT 1").get().id;
  } finally {
    db.close();
  }
}

export default async function globalSetup() {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(STATE_DIR, { recursive: true });

  const incidentId = await seed(path.join(TMP, 'itsc.sqlite'));
  fs.writeFileSync(path.join(TMP, 'seed.json'), JSON.stringify({ incidentId }));

  // A backup made 3 h ago by an earlier run of the server: after the (re)start the status page must still show it
  // and must not start a catch-up backup (t17-system-status).
  const { stampName } = await imp('backend/src/core/time.js');
  const bkDir = path.join(TMP, 'data', 'backups');
  fs.mkdirSync(bkDir, { recursive: true });
  fs.writeFileSync(path.join(bkDir, `itsc-${stampName(Date.now() - 3 * 3600_000, 'Asia/Bangkok')}.sqlite`), 'seed');

  if (!process.env.E2E_SKIP_BUILD) {
    execFileSync(npmCmd, ['run', 'build', '-w', 'frontend'], { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  }

  start('broker', process.execPath, ['simulator/src/broker.js'], {
    MQTT_PORT: String(MQTT_PORT),
    MQTT_AUTH_DB: path.join(TMP, 'itsc.sqlite'),
    MQTT_AUTH_BACKEND_USER: MQTT_BACKEND.user,
    MQTT_AUTH_BACKEND_PASSWORD: MQTT_BACKEND.password,
  });
  await new Promise((r) => setTimeout(r, 1000));
  start('backend', process.execPath, ['backend/src/server.js'], {
    NODE_ENV: 'production',
    COOKIE_SECURE: 'false',
    PUBLIC_BASE_URL: BASE_URL,
    PORT: String(PORT),
    DB_PATH: path.join(TMP, 'itsc.sqlite'),
    DATA_DIR: path.join(TMP, 'data'),
    MQTT_URL: `mqtt://127.0.0.1:${MQTT_PORT}`,
    MQTT_USERNAME: MQTT_BACKEND.user,
    MQTT_PASSWORD: MQTT_BACKEND.password,
    LOG_LEVEL: 'warn',
  });
  try {
    await waitFor(async () => (await fetch(`${BASE_URL}/api/health`)).ok, 'backend /api/health');
    start('simulator', process.execPath, [
      'simulator/src/index.js', '--url', `mqtt://127.0.0.1:${MQTT_PORT}`, '--gateway', 'sim_gw', '--scenario', 'normal', '--interval', '2',
      '--username', 'sim_gw', '--password', SIM_GW_PASSWORD, '--no-restart-offline',
    ]);

    // Log in once per role; tests reuse the stored cookies (login endpoint is rate limited).
    for (const [key, a] of Object.entries(ACCOUNTS)) {
      const ctx = await request.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { Origin: BASE_URL } });
      const res = await ctx.post('/api/auth/login', { data: { username: a.username, password: a.password } });
      if (!res.ok()) throw new Error(`login ${key} failed: ${res.status()}`);
      await ctx.storageState({ path: path.join(STATE_DIR, `${key}.json`) });
      await ctx.dispose();
    }
  } catch (err) {
    killAll();
    throw err;
  }

  return async () => {
    killAll();
  };
}
