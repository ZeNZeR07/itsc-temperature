import request from 'supertest';
import pino from 'pino';
import { openDb, runMigrations } from '../../src/core/db.js';
import { createUsersRepo } from '../../src/modules/auth/users.js';
import { createApp } from '../../src/app.js';

export const PW = 'correct-horse-battery';

export function baseConfig(over = {}) {
  return {
    nodeEnv: 'test', port: 0, dbPath: ':memory:', cookieSecure: true,
    publicBaseUrl: 'http://localhost:5173', logLevel: 'silent', ...over,
  };
}

export function makeApp(over = {}, db) {
  if (!db) {
    db = openDb(':memory:');
    runMigrations(db);
  }
  const app = createApp({ db, config: baseConfig(over), logger: pino({ level: 'silent' }), bcryptRounds: 4 });
  return { app, db, users: createUsersRepo(db, { rounds: 4 }) };
}

export async function seedUsers(users) {
  const admin = await users.create({ username: 'admin', displayName: 'Admin', password: PW, role: 'admin' });
  const staff = await users.create({ username: 'staff', displayName: 'Staff', password: PW, role: 'staff' });
  const viewer = await users.create({ username: 'viewer', displayName: 'Viewer', password: PW, role: 'viewer' });
  return { admin, staff, viewer };
}

export async function loginCookie(app, username, password = PW) {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  return res.headers['set-cookie'][0].split(';')[0];
}
