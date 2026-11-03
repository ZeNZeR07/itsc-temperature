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

export function makeApp(over = {}, db, clock) {
  if (!db) {
    db = openDb(':memory:');
    runMigrations(db);
  }
  const app = createApp({ db, config: baseConfig(over), logger: pino({ level: 'silent' }), bcryptRounds: 4, ...(clock && { clock }) });
  return { app, db, users: createUsersRepo(db, { rounds: 4 }) };
}

// Inserts an active sensor in room 1 and returns its row id.
export function addSensor(db, { mac, name = mac, roomId = 1, x = 5, y = 3, state = 'active' }) {
  const info = db.prepare('INSERT INTO sensors(mac, name, room_id, x_m, y_m, state) VALUES (?, ?, ?, ?, ?, ?)')
    .run(mac, name, roomId, x, y, state);
  return Number(info.lastInsertRowid);
}

export function addRaw(db, sensorId, ts, temp, extra = {}) {
  db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp, humidity, battery, rssi) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(ts, sensorId, extra.raw ?? temp, temp, extra.humidity ?? 50, extra.battery ?? 90, extra.rssi ?? -60);
}

export function addMinute(db, sensorId, tsMin, avg, samples = 1) {
  db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, avg_humidity, samples) VALUES (?, ?, ?, ?, ?, 50, ?)')
    .run(tsMin, sensorId, avg, avg - 0.1, avg + 0.1, samples);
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
