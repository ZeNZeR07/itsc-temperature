import { test, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createFakeClock } from '../../src/core/clock.js';
import { makeApp, seedUsers, loginCookie, addSensor, addRaw, addMinute } from './helpers.js';

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const HOUR = 3600_000;
let app, db, clock, cookie, s1, s2;

beforeEach(async () => {
  clock = createFakeClock(NOW);
  let users;
  ({ app, db, users } = makeApp({}, undefined, clock));
  await seedUsers(users);
  cookie = await loginCookie(app, 'viewer');
  s1 = addSensor(db, { mac: 'aa', name: 'โต๊ะซ้าย', x: 6 });
  s2 = addSensor(db, { mac: 'bb', name: 'โต๊ะขวา', x: 12 });
});

const get = (url) => request(app).get(url).set('Cookie', cookie);

test('all routes require auth', async () => {
  expect((await request(app).get('/api/readings/latest')).status).toBe(401);
  expect((await request(app).get('/api/readings/history?sensorIds=1&from=1&to=2')).status).toBe(401);
  expect((await request(app).get('/api/dashboard/summary')).status).toBe(401);
});

test('latest: online / inRange flags use settings and sensor_offline.after_s', async () => {
  addRaw(db, s1, NOW - 10_000, 27.0); // online, out of range (18-26)
  addRaw(db, s2, NOW - 200_000, 24.0); // older than 180 s -> offline
  const r = await get('/api/readings/latest?roomId=1');
  expect(r.status).toBe(200);
  const [a, b] = r.body.sensors;
  expect(a).toMatchObject({ sensorId: s1, name: 'โต๊ะซ้าย', roomId: 1, temp: 27, online: true, inRange: false, x_m: 6 });
  expect(b).toMatchObject({ sensorId: s2, temp: 24, online: false, inRange: true });
  // changing the threshold changes the result immediately (no caching)
  db.prepare("UPDATE settings SET value = '28' WHERE key = 'temp_max'").run();
  expect((await get('/api/readings/latest')).body.sensors[0].inRange).toBe(true);
  // changing the rule param changes online
  db.prepare("UPDATE alert_rules SET params = '{\"after_s\":300}' WHERE rule_key = 'sensor_offline'").run();
  expect((await get('/api/readings/latest')).body.sensors[1].online).toBe(true);
});

test('latest: sensor with no data has null values, not 0', async () => {
  const r = await get('/api/readings/latest');
  expect(r.body.sensors[0]).toMatchObject({ temp: null, ts: null, online: false, inRange: null });
});

test('latest: roomId filter and disabled sensors are excluded', async () => {
  addSensor(db, { mac: 'cc', roomId: null, state: 'unassigned', x: null, y: null });
  addSensor(db, { mac: 'dd', state: 'disabled' });
  expect((await get('/api/readings/latest?roomId=1')).body.sensors).toHaveLength(2);
  expect((await get('/api/readings/latest')).body.sensors).toHaveLength(3);
});

test('history: auto picks raw / 1m / 1h by range', async () => {
  const q = (span) => `/api/readings/history?sensorIds=${s1}&from=${NOW - span}&to=${NOW}`;
  expect((await get(q(HOUR))).body.bucket).toBe('raw');
  expect((await get(q(24 * HOUR))).body.bucket).toBe('1m');
  expect((await get(q(30 * 24 * HOUR))).body.bucket).toBe('1h');
});

test('history: raw returns points; 1h aggregates from 1m weighted by samples', async () => {
  addRaw(db, s1, NOW - 5 * MIN, 24.5);
  const raw = await get(`/api/readings/history?sensorIds=${s1}&from=${NOW - HOUR}&to=${NOW}`);
  expect(raw.body.series[0].points).toEqual([{ ts: NOW - 5 * MIN, avg: 24.5, min: 24.5, max: 24.5 }]);

  const hourStart = Math.floor((NOW - 2 * 24 * HOUR) / HOUR) * HOUR;
  addMinute(db, s1, hourStart, 20, 1);
  addMinute(db, s1, hourStart + MIN, 26, 3);
  const h = await get(`/api/readings/history?sensorIds=${s1}&from=${hourStart}&to=${hourStart + HOUR - 1}&bucket=1h`);
  expect(h.body.series[0].points).toEqual([{ ts: hourStart, avg: 24.5, min: 19.9, max: 26.1 }]);
});

test('history: range limits', async () => {
  const r1 = await get(`/api/readings/history?sensorIds=${s1}&from=${NOW - 25 * HOUR}&to=${NOW}&bucket=raw`);
  expect(r1.status).toBe(400);
  expect(r1.body.error).toBe('range_too_large_for_raw');
  const r2 = await get(`/api/readings/history?sensorIds=${s1}&from=${NOW - 401 * 24 * HOUR}&to=${NOW}&bucket=1h`);
  expect(r2.status).toBe(400);
  expect((await get(`/api/readings/history?sensorIds=${s1}&from=${NOW}&to=${NOW - 1}`)).status).toBe(400);
  expect((await get('/api/readings/history?sensorIds=abc&from=1&to=2')).status).toBe(400);
});

test('history: caps at 10000 points per series, dropping the oldest, truncated=true', async () => {
  const ins = db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, avg_humidity, samples) VALUES (?, ?, ?, ?, ?, 50, 1)');
  const start = NOW - 7 * 24 * HOUR;
  db.transaction(() => { for (let i = 0; i < 10_050; i++) ins.run(start + i * MIN, s1, 24, 24, 24); })();
  const r = await get(`/api/readings/history?sensorIds=${s1}&from=${start}&to=${NOW}&bucket=1m`);
  expect(r.body.truncated).toBe(true);
  const pts = r.body.series[0].points;
  expect(pts).toHaveLength(10_000);
  expect(pts[0].ts).toBe(start + 50 * MIN);
  expect(pts.at(-1).ts).toBe(start + 10_049 * MIN);
  const small = await get(`/api/readings/history?sensorIds=${s2}&from=${start}&to=${NOW}&bucket=1m`);
  expect(small.body.truncated).toBe(false);
});

test('summary: empty room gives nulls, never 0', async () => {
  const r = await get('/api/dashboard/summary?roomId=1');
  expect(r.status).toBe(200);
  expect(r.body).toMatchObject({
    avgTemp: null, onlineSensors: 0, totalSensors: 2, inRangePct24h: null, openIncidents: 0,
    lastUpdate: null, tempMin: 18, tempMax: 26,
  });
});

test('summary: averages online sensors, 24h in-range %, open incidents', async () => {
  addRaw(db, s1, NOW - 10_000, 24);
  addRaw(db, s2, NOW - 20_000, 27);
  addRaw(db, s2, NOW - 400_000, 10); // old, ignored by latest
  addMinute(db, s1, NOW - 30 * MIN, 24);
  addMinute(db, s1, NOW - 29 * MIN, 24);
  addMinute(db, s1, NOW - 28 * MIN, 30);
  addMinute(db, s1, NOW - 2 * 24 * HOUR, 40); // outside 24h
  const ins = db.prepare('INSERT INTO incidents(type, target_kind, target_id, state, opened_at) VALUES (?, ?, ?, ?, ?)');
  ins.run('temp_out_of_range', 'sensor', s1, 'open', NOW);
  ins.run('sensor_offline', 'sensor', s2, 'technician_requested', NOW);
  ins.run('low_battery', 'sensor', s2, 'resolved', NOW);
  ins.run('gateway_offline', 'gateway', 1, 'open', NOW);
  const r = await get('/api/dashboard/summary?roomId=1');
  expect(r.body).toMatchObject({ avgTemp: 25.5, onlineSensors: 2, totalSensors: 2, openIncidents: 2, lastUpdate: NOW - 10_000 });
  expect(r.body.inRangePct24h).toBeCloseTo(66.67, 2);
  expect((await get('/api/dashboard/summary')).body.openIncidents).toBe(3);
});
