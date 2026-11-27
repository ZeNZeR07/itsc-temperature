import { test, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createFakeClock } from '../../src/core/clock.js';
import { makeApp, seedUsers, loginCookie, addSensor } from './helpers.js';

const NOW = 1_800_000_000_000;
const MIN = 60_000;
let app, db, cookie, s1;

beforeEach(async () => {
  const clock = createFakeClock(NOW);
  let users;
  ({ app, db, users } = makeApp({}, undefined, clock));
  await seedUsers(users);
  cookie = await loginCookie(app, 'staff'); // raw data is staff/admin only (viewer: 403, see rbac.test.js)
  s1 = addSensor(db, { mac: 'aa', name: 'raw test', x: 6 });
  const ins = db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp, humidity, battery, rssi) VALUES (?, ?, ?, ?, ?, ?, ?)');
  ins.run(NOW - 5 * MIN, s1, 24.0, 24.5, 55, 88, -70);
  ins.run(NOW - 2 * MIN, s1, 24.2, 24.7, 56, 88, -71);
  ins.run(NOW - 3 * 3600_000, s1, 23.0, 23.5, 50, 89, -69); // 3 h ago
});

const get = (url) => request(app).get(url).set('Cookie', cookie);

test('raw readings require login', async () => {
  expect((await request(app).get(`/api/sensors/${s1}/raw`)).status).toBe(401);
});

test('returns raw rows newest first with raw and corrected temperature, humidity, battery and rssi', async () => {
  const r = await get(`/api/sensors/${s1}/raw?hours=1`);
  expect(r.status).toBe(200);
  expect(r.body.rows).toEqual([
    { ts: NOW - 2 * MIN, temp_raw: 24.2, temp: 24.7, humidity: 56, battery: 88, rssi: -71 },
    { ts: NOW - 5 * MIN, temp_raw: 24.0, temp: 24.5, humidity: 55, battery: 88, rssi: -70 },
  ]);
  expect(r.body.hours).toBe(1);
});

test('hours widens the window (6 h includes the 3 h old row) and defaults to 1', async () => {
  expect((await get(`/api/sensors/${s1}/raw?hours=6`)).body.rows).toHaveLength(3);
  expect((await get(`/api/sensors/${s1}/raw`)).body.rows).toHaveLength(2);
});

test('caps at 2000 rows and says so with truncated', async () => {
  expect((await get(`/api/sensors/${s1}/raw?hours=1`)).body.truncated).toBe(false);
  const ins = db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp) VALUES (?, ?, 24, 24)');
  db.transaction(() => { for (let i = 0; i < 2001; i++) ins.run(NOW - 10 * 3600_000 + i * 1000, s1); })();
  const r = await get(`/api/sensors/${s1}/raw?hours=24`);
  expect(r.body.rows).toHaveLength(2000);
  expect(r.body.truncated).toBe(true);
});

test('only 1, 6 or 24 hours are allowed and unknown sensors are 404', async () => {
  expect((await get(`/api/sensors/${s1}/raw?hours=48`)).status).toBe(400);
  expect((await get('/api/sensors/9999/raw')).status).toBe(404);
});

test('g9: from/to asks for exactly that span (the zoomed chart), still newest first and capped', async () => {
  const r = await get(`/api/sensors/${s1}/raw?from=${NOW - 4 * MIN}&to=${NOW}`);
  expect(r.status).toBe(200);
  expect(r.body.rows.map((x) => x.ts)).toEqual([NOW - 2 * MIN]);
  expect(r.body.from).toBe(NOW - 4 * MIN);
  expect(r.body.to).toBe(NOW);
  // an older span (3 h ago) is reachable although hours would cap at 24 and default at 1
  const old = await get(`/api/sensors/${s1}/raw?from=${NOW - 3 * 3600_000 - MIN}&to=${NOW - 3 * 3600_000 + MIN}`);
  expect(old.body.rows).toHaveLength(1);
  expect(old.body.truncated).toBe(false);
});

test('g9: from/to must come together, be in order and span at most 24 hours; viewer is still refused', async () => {
  expect((await get(`/api/sensors/${s1}/raw?from=${NOW - MIN}`)).status).toBe(400);
  expect((await get(`/api/sensors/${s1}/raw?to=${NOW}`)).status).toBe(400);
  expect((await get(`/api/sensors/${s1}/raw?from=${NOW}&to=${NOW - MIN}`)).status).toBe(400);
  expect((await get(`/api/sensors/${s1}/raw?from=${NOW - 25 * 3600_000}&to=${NOW}`)).status).toBe(400);
  expect((await get(`/api/sensors/${s1}/raw?from=abc&to=${NOW}`)).status).toBe(400);
  expect((await get(`/api/sensors/9999/raw?from=${NOW - MIN}&to=${NOW}`)).status).toBe(404);
  const viewer = await loginCookie(app, 'viewer');
  expect((await request(app).get(`/api/sensors/${s1}/raw?from=${NOW - MIN}&to=${NOW}`).set('Cookie', viewer)).status).toBe(403);
});
