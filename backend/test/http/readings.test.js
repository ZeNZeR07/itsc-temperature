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
  db.prepare('DELETE FROM room_hours WHERE room_id = 1').run(); // these tests count on a 24 h basis; opening-hours coverage is in readingsHours.test.js
  s1 = addSensor(db, { mac: 'aa', name: 'โต๊ะซ้าย', x: 6 });
  s2 = addSensor(db, { mac: 'bb', name: 'โต๊ะขวา', x: 12 });
});

const get = (url) => request(app).get(url).set('Cookie', cookie);

test('all routes require auth', async () => {
  expect((await request(app).get('/api/readings/latest')).status).toBe(401);
  expect((await request(app).get('/api/readings/history?sensorIds=1&from=1&to=2')).status).toBe(401);
  expect((await request(app).get('/api/dashboard/summary')).status).toBe(401);
});

test('latest: marks a simulated sensor (MAC 02:51:4d…) with simulated:true, a real one false — no MAC is sent', async () => {
  const sim = addSensor(db, { mac: '02514d000001', name: 'จำลอง', x: 18 });
  const real = addSensor(db, { mac: 'a4c1384167e1', name: 'จริง', x: 20 });
  addRaw(db, sim, NOW - 10_000, 24);
  const r = await get('/api/readings/latest?roomId=1');
  const by = (id) => r.body.sensors.find((x) => x.sensorId === id);
  expect(by(sim).simulated).toBe(true);
  expect(by(real).simulated).toBe(false);
  expect(by(s1).simulated).toBe(false);
  expect(JSON.stringify(r.body)).not.toMatch(/02514d|a4c138/i);
});

test('latest: online / inRange flags use settings and sensor_offline.after_s', async () => {
  addRaw(db, s1, NOW - 10_000, 27.0); // online, out of range (18-26)
  addRaw(db, s2, NOW - 200_000, 24.0); // older than 180 s -> offline
  const r = await get('/api/readings/latest?roomId=1');
  expect(r.status).toBe(200);
  const [a, b] = r.body.sensors;
  expect(a).toMatchObject({ sensorId: s1, name: 'โต๊ะซ้าย', roomId: 1, temp: 27, online: true, neverReported: false, inRange: false, x_m: 6 });
  expect(b).toMatchObject({ sensorId: s2, temp: 24, online: false, neverReported: false, inRange: true }); // reported once, now silent: ออฟไลน์, not never-reported
  // changing the threshold changes the result immediately (no caching)
  db.prepare("UPDATE settings SET value = '28' WHERE key = 'temp_max'").run();
  expect((await get('/api/readings/latest')).body.sensors[0].inRange).toBe(true);
  // changing the rule param changes online
  db.prepare("UPDATE alert_rules SET params = '{\"after_s\":300}' WHERE rule_key = 'sensor_offline'").run();
  expect((await get('/api/readings/latest')).body.sensors[1].online).toBe(true);
});

test('latest: sensor with no data has null values, not 0', async () => {
  const r = await get('/api/readings/latest');
  expect(r.body.sensors[0]).toMatchObject({ temp: null, ts: null, online: false, inRange: null, neverReported: true });
});

test('latest: a sensor whose raw rows were purged but has 1-minute history is offline, not "never reported"', async () => {
  db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, samples) VALUES (?,?,?,?,?,1)').run(NOW - 40 * 24 * HOUR, s1, 24, 24, 24);
  const r = await get('/api/readings/latest?roomId=1');
  const a = r.body.sensors.find((x) => x.sensorId === s1);
  expect(a).toMatchObject({ temp: null, online: false, neverReported: false });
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

const DAY = 24 * HOUR;

test('week: requires auth and validates roomId', async () => {
  expect((await request(app).get('/api/dashboard/week')).status).toBe(401);
  expect((await get('/api/dashboard/week?roomId=abc')).status).toBe(400);
  expect((await get('/api/dashboard/week?roomId=0')).status).toBe(400);
});

test('week: no data gives nulls and empty lists, never 0%', async () => {
  const r = await get('/api/dashboard/week?roomId=1');
  expect(r.status).toBe(200);
  expect(r.body).toMatchObject({
    from: NOW - 7 * DAY, to: NOW, inRangePct7d: null, coveragePct: 0, incomplete: true,
    incidentsOpened: 0, incidentsStillOpen: 0, topAc: [],
  });
});

test('week: 7-day in-range %, incomplete note, incidents and top AC', async () => {
  addMinute(db, s1, NOW - 6 * DAY, 24);
  addMinute(db, s1, NOW - 3 * DAY, 24);
  addMinute(db, s1, NOW - 2 * DAY, 30); // out of range
  addMinute(db, s2, NOW - 1 * DAY, 25);
  addMinute(db, s2, NOW - 8 * DAY, 40); // outside 7 days, ignored
  const ins = db.prepare('INSERT INTO incidents(type, target_kind, target_id, state, opened_at) VALUES (?, ?, ?, ?, ?)');
  ins.run('temp_out_of_range', 'sensor', s1, 'resolved', NOW - 5 * DAY);
  ins.run('sensor_offline', 'sensor', s2, 'open', NOW - 1 * DAY);
  ins.run('ac_zone_hotter', 'ac_zone', 2, 'technician_requested', NOW - 2 * DAY);
  ins.run('ac_zone_hotter', 'ac_zone', 2, 'auto_resolved', NOW - 4 * DAY);
  ins.run('ac_zone_hotter', 'ac_zone', 2, 'resolved', NOW - 3 * DAY);
  ins.run('ac_zone_hotter', 'ac_zone', 1, 'resolved', NOW - 6 * DAY);
  ins.run('ac_zone_hotter', 'ac_zone', 3, 'resolved', NOW - 6 * DAY);
  ins.run('ac_zone_hotter', 'ac_zone', 4, 'resolved', NOW - 6 * DAY);
  ins.run('ac_zone_hotter', 'ac_zone', 4, 'resolved', NOW - 5 * DAY);
  ins.run('temp_out_of_range', 'sensor', s1, 'open', NOW - 9 * DAY); // too old
  ins.run('gateway_offline', 'gateway', 1, 'open', NOW - 1 * DAY); // no room
  db.prepare("UPDATE ac_units SET name = 'แอร์หน้าห้อง' WHERE id = 2").run();
  const r = await get('/api/dashboard/week?roomId=1');
  expect(r.body.inRangePct7d).toBeCloseTo(75, 2);
  expect(r.body.incomplete).toBe(true); // 4 minutes out of 2 sensors * 7 days
  expect(r.body.coveragePct).toBeLessThan(1);
  expect(r.body.incidentsOpened).toBe(9);
  expect(r.body.incidentsStillOpen).toBe(2);
  expect(r.body.topAc).toEqual([
    { acId: 2, code: 'AC-2', name: 'แอร์หน้าห้อง', count: 3 },
    { acId: 4, code: 'AC-4', name: 'แอร์ 4', count: 2 },
    { acId: 1, code: 'AC-1', name: 'แอร์ 1', count: 1 },
  ]);
  // never expose a confidence for AC values
  expect(JSON.stringify(r.body)).not.toMatch(/confidence/i);
  // without roomId the gateway incident counts too
  const all = await get('/api/dashboard/week');
  expect(all.body.incidentsOpened).toBe(10);
});

test('week: full coverage is not flagged incomplete; thresholds come from settings', async () => {
  db.prepare("UPDATE sensors SET state = 'disabled' WHERE id = ?").run(s2);
  const ins = db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, avg_humidity, samples) VALUES (?, ?, ?, ?, ?, 50, 1)');
  db.transaction(() => { for (let i = 0; i < 7 * 24 * 60; i++) ins.run(NOW - (i + 1) * MIN, s1, i % 4 === 0 ? 30 : 24, 24, 24); })();
  db.prepare("UPDATE ac_units SET name = 'แอร์หน้าห้อง' WHERE id = 2").run();
  const r = await get('/api/dashboard/week?roomId=1');
  expect(r.body.inRangePct7d).toBeCloseTo(75, 2);
  expect(r.body.coveragePct).toBe(100);
  expect(r.body.incomplete).toBe(false);
  db.prepare("UPDATE settings SET value = '31' WHERE key = 'temp_max'").run();
  expect((await get('/api/dashboard/week?roomId=1')).body.inRangePct7d).toBe(100);
});

test('week: enoughData follows coverage_min_pct (default 50, from settings)', async () => {
  addMinute(db, s1, NOW - 1 * DAY, 24); // 1 minute out of 2 sensors * 7 days
  const low = (await get('/api/dashboard/week?roomId=1')).body;
  expect(low).toMatchObject({ coverageMinPct: 50, enoughData: false });
  expect(low.inRangePct7d).toBe(100); // still reported, the UI decides what is shown big
  db.prepare("INSERT INTO settings(key, value) VALUES ('coverage_min_pct', '0') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  expect((await get('/api/dashboard/week?roomId=1')).body).toMatchObject({ coverageMinPct: 0, enoughData: true });
});

test('summary: 24 h coverage and enoughData', async () => {
  const ins = db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, avg_humidity, samples) VALUES (?, ?, ?, ?, ?, 50, 1)');
  db.transaction(() => { for (let i = 0; i < 720; i++) ins.run(NOW - (i + 1) * MIN, s1, 24, 24, 24); })(); // s1: 12 h of 24 h, s2: none
  const s = (await get('/api/dashboard/summary?roomId=1')).body;
  expect(s.coveragePct24h).toBe(25);
  expect(s).toMatchObject({ coverageMinPct: 50, enoughData: false, inRangePct24h: 100 });
});

test('latest?includeDisabled=1 lists a switched-off sensor at its place without any value; default still hides it', async () => {
  const sid = addSensor(db, { mac: 'dz', name: 'ปิดอยู่', state: 'disabled', x: 3, y: 2 });
  addRaw(db, sid, Date.now(), 99);
  const plain = await request(app).get('/api/readings/latest?roomId=1').set('Cookie', cookie);
  expect(plain.body.sensors.map((s) => s.sensorId)).not.toContain(sid);
  const plan = await request(app).get('/api/readings/latest?roomId=1&includeDisabled=1').set('Cookie', cookie);
  expect(plan.body.sensors.find((s) => s.sensorId === sid)).toMatchObject({ state: 'disabled', x_m: 3, y_m: 2, temp: null, ts: null, online: false, inRange: null });
  const sum = await request(app).get('/api/dashboard/summary?roomId=1').set('Cookie', cookie);
  expect(sum.body.totalSensors).toBe(2); // s1 + s2 only: the disabled one is not counted
});

test('latest also carries tempRaw (the reading before the offset) for the calibration page', async () => {
  addRaw(db, s1, NOW - 10_000, 24.1, { raw: 24.6 });
  const r = await get('/api/readings/latest?roomId=1');
  expect(r.body.sensors[0]).toMatchObject({ sensorId: s1, temp: 24.1, tempRaw: 24.6 });
  expect(r.body.sensors[1].tempRaw).toBeNull();
});

// ---- g3-data part 2: calibrated (default) vs raw sensor values in the history
function addMinuteRaw(sensorId, tsMin, avg, avgRaw) {
  db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, avg_humidity, samples, avg_raw) VALUES (?,?,?,?,?,50,2,?)')
    .run(tsMin, sensorId, avg, avg - 0.1, avg + 0.1, avgRaw);
}
const hq = (extra = '') => `/api/readings/history?sensorIds=${s1}&from=${NOW - 2 * HOUR}&to=${NOW}${extra}`;

test('history: 1m default is the calibrated avg; values=raw gives avg_raw (offset -0.5 -> raw is 0.5 higher), min/max shifted the same', async () => {
  addMinuteRaw(s1, NOW - 3 * MIN, 24.0, 24.5);
  const cal = (await get(hq('&bucket=1m'))).body;
  expect(cal.values).toBe('calibrated');
  expect(cal.series[0].points[0]).toMatchObject({ avg: 24, min: 23.9, max: 24.1 });
  const raw = (await get(hq('&bucket=1m&values=raw'))).body;
  expect(raw.values).toBe('raw');
  const p = raw.series[0].points[0];
  expect(p.avg).toBe(24.5);
  expect(p.min).toBe(24.4); // rounded like avg, no float noise
  expect(p.max).toBe(24.6);
});

test('history raw mode: minutes without avg_raw are left out (no data), not shown as the calibrated value', async () => {
  addMinuteRaw(s1, NOW - 3 * MIN, 24.0, 24.5);
  addMinuteRaw(s1, NOW - 2 * MIN, 25.0, null); // older minute from before the backfill
  const raw = (await get(hq('&bucket=1m&values=raw'))).body;
  expect(raw.series[0].points.map((p) => p.avg)).toEqual([24.5]);
  expect((await get(hq('&bucket=1m'))).body.series[0].points).toHaveLength(2);
});

test('history 1h raw mode weights avg_raw by samples and ignores minutes without it', async () => {
  const hourStart = Math.floor(NOW / HOUR) * HOUR - HOUR;
  addMinuteRaw(s1, hourStart + MIN, 24, 25);
  addMinuteRaw(s1, hourStart + 2 * MIN, 24, 27);
  addMinuteRaw(s1, hourStart + 3 * MIN, 30, null);
  const q = `/api/readings/history?sensorIds=${s1}&from=${hourStart}&to=${hourStart + HOUR - 1}&bucket=1h&values=raw`;
  const p = (await get(q)).body.series[0].points;
  expect(p).toHaveLength(1);
  expect(p[0].avg).toBe(26);
});

test('history raw bucket returns temp_raw in raw mode and temp otherwise', async () => {
  addRaw(db, s1, NOW - 5000, 24.0, { raw: 24.5 });
  expect((await get(hq('&bucket=raw'))).body.series[0].points[0].avg).toBe(24);
  expect((await get(hq('&bucket=raw&values=raw'))).body.series[0].points[0].avg).toBe(24.5);
});

test('history rejects an unknown values option', async () => {
  expect((await get(hq('&values=foo'))).status).toBe(400);
});

test('history raw mode min/max are rounded to 2 decimals (no float noise from the offset shift)', async () => {
  db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, avg_humidity, samples, avg_raw) VALUES (?,?,?,?,?,50,2,?)')
    .run(NOW - 3 * MIN, s1, 23.987654, 23.887654, 24.087654, 24.487654);
  const p = (await get(hq('&bucket=1m&values=raw'))).body.series[0].points[0];
  expect(p).toMatchObject({ avg: 24.49, min: 24.39, max: 24.59 });
});
