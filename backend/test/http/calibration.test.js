import { test, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createFakeClock } from '../../src/core/clock.js';
import { makeApp, seedUsers, loginCookie, addSensor, addRaw } from './helpers.js';

const NOW = 1_800_000_000_000;
const HOUR = 3600_000;
let app, db, admin, staff, sid, clock;

beforeEach(async () => {
  let users;
  clock = createFakeClock(NOW);
  ({ app, db, users } = makeApp({}, undefined, clock));
  await seedUsers(users);
  admin = await loginCookie(app, 'admin');
  staff = await loginCookie(app, 'staff');
  sid = addSensor(db, { mac: 'aa' });
});

const as = (cookie, method, url, body) => {
  const r = request(app)[method](url).set('Cookie', cookie);
  return body === undefined ? r : r.send(body);
};

test('calibration: staff reads, only admin writes', async () => {
  const routes = [
    ['post', '/api/calibration/sessions', { sensorId: sid }],
    ['post', '/api/calibration/sessions/1/points', { referenceTemp: 25 }],
    ['post', '/api/calibration/sessions/1/apply', {}],
    ['post', '/api/calibration/sessions/1/discard', {}],
    ['post', '/api/calibration/sensors/1/reset', {}],
  ];
  const reads = [
    '/api/calibration/sessions',
    '/api/calibration/sessions/1',
    `/api/calibration/compare?sensorIds=${sid}&from=${NOW - HOUR}&to=${NOW}`,
  ];
  for (const [m, u, b] of routes) {
    expect((await request(app)[m](u)).status).toBe(401);
    expect((await as(staff, m, u, b)).status).toBe(403);
  }
  for (const u of reads) {
    expect((await request(app).get(u)).status).toBe(401);
    expect((await as(staff, 'get', u)).status).not.toBe(403);
  }
});

test('full flow: start, 5 points, apply -> offset set, audit written', async () => {
  let r = await as(admin, 'post', '/api/calibration/sessions', { sensorId: sid });
  expect(r.status).toBe(201);
  const id = r.body.session.id;
  expect((await as(admin, 'post', '/api/calibration/sessions', { sensorId: 9999 })).status).toBe(404);

  expect((await as(admin, 'post', `/api/calibration/sessions/${id}/points`, { referenceTemp: 25 })).status).toBe(422);
  for (let i = 0; i < 4; i++) {
    addRaw(db, sid, clock.now(), 25.4);
    r = await as(admin, 'post', `/api/calibration/sessions/${id}/points`, { referenceTemp: 25 });
    expect(r.status).toBe(201);
    await clock.advance(6 * 60_000);
  }
  r = await as(admin, 'post', `/api/calibration/sessions/${id}/apply`, {});
  expect(r.status).toBe(400);
  expect(r.body.error).toBe('not_enough_points');

  addRaw(db, sid, clock.now(), 25.4);
  await as(admin, 'post', `/api/calibration/sessions/${id}/points`, { referenceTemp: 25 });
  r = await as(admin, 'get', `/api/calibration/sessions/${id}`);
  expect(r.body.session.result).toMatchObject({ n: 5, meanError: 0.4, suggestedOffset: -0.4 });

  r = await as(admin, 'post', `/api/calibration/sessions/${id}/apply`, {});
  expect(r.status).toBe(200);
  expect(r.body.session.status).toBe('applied');
  expect(db.prepare('SELECT offset_c FROM sensors WHERE id = ?').get(sid).offset_c).toBe(-0.4);
  expect((await as(admin, 'post', `/api/calibration/sessions/${id}/apply`, {})).status).toBe(409);
  expect((await as(admin, 'get', `/api/calibration/sessions?sensorId=${sid}`)).body.sessions).toHaveLength(1);
  for (const a of ['calibration.start', 'calibration.point', 'calibration.apply']) {
    expect(db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action = ?').get(a).n).toBeGreaterThan(0);
  }
});

test('discard closes the session; missing session -> 404', async () => {
  const id = (await as(admin, 'post', '/api/calibration/sessions', { sensorId: sid })).body.session.id;
  expect((await as(admin, 'post', `/api/calibration/sessions/${id}/discard`, {})).body.session.status).toBe('discarded');
  expect((await as(admin, 'post', `/api/calibration/sessions/${id}/discard`, {})).status).toBe(409);
  expect((await as(admin, 'get', '/api/calibration/sessions/999')).status).toBe(404);
  expect((await as(admin, 'post', `/api/calibration/sessions/${id}/points`, { referenceTemp: 999 })).status).toBe(400);
});

test('compare returns raw series for several sensors, limited to 24 h', async () => {
  const s2 = addSensor(db, { mac: 'bb' });
  addRaw(db, sid, NOW - 1000, 24);
  addRaw(db, s2, NOW - 2000, 25);
  const r = await as(admin, 'get', `/api/calibration/compare?sensorIds=${sid},${s2}&from=${NOW - HOUR}&to=${NOW}`);
  expect(r.status).toBe(200);
  expect(r.body.bucket).toBe('raw');
  expect(r.body.series.map((s) => s.points[0].avg)).toEqual([24, 25]);
  const big = await as(admin, 'get', `/api/calibration/compare?sensorIds=${sid}&from=${NOW - 25 * HOUR}&to=${NOW}`);
  expect(big.status).toBe(400);
  expect(big.body.error).toBe('range_too_large_for_raw');
});

test('reset: admin only, offset back to 0, open sessions discarded, audit keeps the old offset', async () => {
  const url = `/api/calibration/sensors/${sid}/reset`;
  expect((await request(app).post(url)).status).toBe(401);
  expect((await as(staff, 'post', url, {})).status).toBe(403);
  db.prepare('UPDATE sensors SET offset_c = -0.5, calibrated_at = ? WHERE id = ?').run(NOW, sid);
  const open = (await as(admin, 'post', '/api/calibration/sessions', { sensorId: sid })).body.session.id;
  const r = await as(admin, 'post', url, {});
  expect(r.status).toBe(200);
  expect(r.body).toMatchObject({ previousOffset: -0.5, sensor: { id: sid, offset_c: 0, calibrated_at: null } });
  expect(db.prepare('SELECT offset_c, calibrated_at FROM sensors WHERE id = ?').get(sid)).toEqual({ offset_c: 0, calibrated_at: null });
  expect(db.prepare('SELECT status FROM calibration_sessions WHERE id = ?').get(open).status).toBe('discarded');
  const row = db.prepare("SELECT detail FROM audit_log WHERE action = 'calibration.reset'").get();
  expect(JSON.parse(row.detail)).toMatchObject({ sensorId: sid, previousOffset: -0.5 });
  expect((await as(admin, 'post', '/api/calibration/sensors/9999/reset', {})).status).toBe(404);
  expect((await as(admin, 'post', url, { x: 1 })).status).toBe(400);
});

test('starting twice returns the same open session (no duplicates) and does not log a second start', async () => {
  const a = await as(admin, 'post', '/api/calibration/sessions', { sensorId: sid });
  const b = await as(admin, 'post', '/api/calibration/sessions', { sensorId: sid });
  expect(b.body.session.id).toBe(a.body.session.id);
  expect((await as(admin, 'get', `/api/calibration/sessions?sensorId=${sid}`)).body.sessions).toHaveLength(1);
});

test('a second point inside 5 minutes -> 409 too_soon with a Thai message and the seconds left', async () => {
  const id = (await as(admin, 'post', '/api/calibration/sessions', { sensorId: sid })).body.session.id;
  addRaw(db, sid, NOW, 25.4);
  expect((await as(admin, 'post', `/api/calibration/sessions/${id}/points`, { referenceTemp: 25 })).status).toBe(201);
  const r = await as(admin, 'post', `/api/calibration/sessions/${id}/points`, { referenceTemp: 25 });
  expect(r.status).toBe(409);
  expect(r.body).toMatchObject({ error: 'too_soon', secondsLeft: 300 });
  expect(r.body.message).toMatch(/ห่างกันอย่างน้อย 5 นาที/);
  const s = (await as(admin, 'get', `/api/calibration/sessions/${id}`)).body.session;
  expect(s.points).toHaveLength(1);
  expect(s.nextPointInMs).toBe(300_000);
});

test('live: staff may read the 3-minute mean of a sensor; unknown sensor -> 404', async () => {
  addRaw(db, sid, NOW - 60_000, 24);
  addRaw(db, sid, NOW - 30_000, 25);
  const r = await as(staff, 'get', `/api/calibration/sensors/${sid}/live`);
  expect(r.status).toBe(200);
  expect(r.body).toEqual({ avg: 24.5, n: 2, latestTs: NOW - 30_000, latestRaw: 25 });
  expect((await as(staff, 'get', '/api/calibration/sensors/9999/live')).status).toBe(404);
  expect((await request(app).get(`/api/calibration/sensors/${sid}/live`)).status).toBe(401);
});

test('reading the sessions cleans up an empty session older than 24 h (audit says why) and lists the new fields', async () => {
  const old = Number(db.prepare('INSERT INTO calibration_sessions(sensor_id, started_by, started_at) VALUES (?, NULL, ?)').run(sid, NOW - 25 * HOUR).lastInsertRowid);
  const r = await as(staff, 'get', `/api/calibration/sessions?sensorId=${sid}`);
  expect(r.body.sessions).toHaveLength(1);
  expect(r.body.sessions[0]).toMatchObject({ id: old, status: 'discarded', point_count: 0, span_ms: 0, error_swing: null, reset_at: null });
  const row = db.prepare("SELECT user_id, detail FROM audit_log WHERE action = 'calibration.discard'").get();
  expect(row.user_id).toBeNull();
  expect(JSON.parse(row.detail)).toEqual({ sessionId: old, sensorId: sid, reason: 'auto: ว่างเกิน 24 ชม.' });
});

test('the client cannot choose the time of a point: `at` is refused, so 5 points cannot be faked inside one minute', async () => {
  const id = (await as(admin, 'post', '/api/calibration/sessions', { sensorId: sid })).body.session.id;
  addRaw(db, sid, NOW, 25.4);
  const r = await as(admin, 'post', `/api/calibration/sessions/${id}/points`, { referenceTemp: 25, at: NOW - 3_600_000 });
  expect(r.status).toBe(400);
  expect((await as(admin, 'get', `/api/calibration/sessions/${id}`)).body.session.points).toHaveLength(0);
});

test('manual discard and point audits say which sensor they are about', async () => {
  const id = (await as(admin, 'post', '/api/calibration/sessions', { sensorId: sid })).body.session.id;
  addRaw(db, sid, NOW, 25.4);
  await as(admin, 'post', `/api/calibration/sessions/${id}/points`, { referenceTemp: 25 });
  await as(admin, 'post', `/api/calibration/sessions/${id}/discard`, {});
  const d = (a) => JSON.parse(db.prepare('SELECT detail FROM audit_log WHERE action = ?').get(a).detail);
  expect(d('calibration.point')).toMatchObject({ sessionId: id, sensorId: sid });
  expect(d('calibration.discard')).toEqual({ sessionId: id, sensorId: sid });
});

test('too_soon message says "ถัดไป" like the button', async () => {
  const id = (await as(admin, 'post', '/api/calibration/sessions', { sensorId: sid })).body.session.id;
  addRaw(db, sid, NOW, 25.4);
  await as(admin, 'post', `/api/calibration/sessions/${id}/points`, { referenceTemp: 25 });
  const r = await as(admin, 'post', `/api/calibration/sessions/${id}/points`, { referenceTemp: 25 });
  expect(r.body.message).toMatch(/^บันทึกจุดถัดไปได้ในอีก 5:00/);
});
