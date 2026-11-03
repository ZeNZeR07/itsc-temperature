import { test, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/server.js';

const cleanups = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()();
});

function spyLogger() {
  const l = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), fatal: vi.fn(), trace: vi.fn() };
  l.child = () => l;
  return l;
}

test('first run with no users: warns to run create-admin and every protected endpoint is 401 — Review Focus 5', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'itsc-srv-'));
  const logger = spyLogger();
  const srv = await startServer({ DB_PATH: path.join(dir, 'a.sqlite'), PORT: '0', COOKIE_SECURE: 'false', MQTT_ENABLED: 'false', DATA_DIR: dir }, { logger });
  cleanups.push(async () => {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  expect(srv.port).toBeGreaterThan(0);
  expect(logger.warn.mock.calls.some((c) => c.join(' ').includes('create-admin'))).toBe(true);

  const base = `http://127.0.0.1:${srv.port}`;
  expect((await fetch(`${base}/api/auth/me`)).status).toBe(401);
  expect((await fetch(`${base}/api/users`)).status).toBe(401);
  expect((await fetch(`${base}/api/auth/logout`, { method: 'POST' })).status).toBe(401);
  const health = await fetch(`${base}/api/health`);
  expect(health.status).toBe(200);
  expect((await health.json()).status).toBe('ok');
});

test('does not warn when a user exists', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'itsc-srv-'));
  const env = { DB_PATH: path.join(dir, 'b.sqlite'), PORT: '0', COOKIE_SECURE: 'false', MQTT_ENABLED: 'false', DATA_DIR: dir };
  const { openDb, runMigrations } = await import('../src/core/db.js');
  const { createUsersRepo } = await import('../src/modules/auth/users.js');
  const db = openDb(env.DB_PATH);
  runMigrations(db);
  await createUsersRepo(db, { rounds: 4 }).create({ username: 'admin', displayName: 'A', password: 'long-enough-pw', role: 'admin' });
  db.close();
  const logger = spyLogger();
  const srv = await startServer(env, { logger });
  cleanups.push(async () => {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  expect(logger.warn).not.toHaveBeenCalled();
});

test('started server wires the live Telegram sender into POST /api/notifier/test', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'itsc-srv-'));
  const env = { DB_PATH: path.join(dir, 'c.sqlite'), PORT: '0', COOKIE_SECURE: 'false', MQTT_ENABLED: 'false', DATA_DIR: dir };
  const { openDb, runMigrations } = await import('../src/core/db.js');
  const { createUsersRepo } = await import('../src/modules/auth/users.js');
  const db = openDb(env.DB_PATH);
  runMigrations(db);
  await createUsersRepo(db, { rounds: 4 }).create({ username: 'admin', displayName: 'A', password: 'long-enough-pw', role: 'admin' });
  db.close();
  const srv = await startServer(env, { logger: spyLogger() });
  cleanups.push(async () => {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${srv.port}`;
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'long-enough-pw' }),
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const post = await fetch(`${base}/api/notifier/test`, { method: 'POST', headers: { cookie } });
  expect(await post.json()).toEqual({ ok: false, error: 'token_missing' });
  expect((await fetch(`${base}/api/incidents`, { headers: { cookie } })).status).toBe(200);
  expect((await fetch(`${base}/api/rules`, { headers: { cookie } })).status).toBe(200);
});
