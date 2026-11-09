import { test, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { makeApp, seedUsers, loginCookie, addRaw, addMinute } from './helpers.js';
import { createDevicesRepo } from '../../src/modules/devices/repo.js';
import { systemClock } from '../../src/core/clock.js';

// t22: sensors are listed in the order they were added; a deleted sensor that a gateway hears again is a discovered
// sensor again; adding a sensor that already has history offers to wipe it.
let app, db, admin, staff, viewer;

beforeEach(async () => {
  let users;
  ({ app, db, users } = makeApp());
  await seedUsers(users);
  admin = await loginCookie(app, 'admin');
  staff = await loginCookie(app, 'staff');
  viewer = await loginCookie(app, 'viewer');
});

const as = (cookie, method, url, body) => {
  const r = request(app)[method](url).set('Cookie', cookie);
  return body === undefined ? r : r.send(body);
};
const audits = (action) => db.prepare('SELECT * FROM audit_log WHERE action = ?').all(action).map((a) => ({ ...a, detail: JSON.parse(a.detail) }));
const names = async (url = '/api/sensors') => (await as(admin, 'get', url)).body.sensors.map((s) => s.name);
const count = (table, id) => db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE sensor_id = ?`).get(id).n;

// what ingest does when a gateway hears a MAC that is not (or no longer) live: the same repo call
function hear(mac, label = 'MI_X') {
  const devices = createDevicesRepo(db, { clock: systemClock });
  const gw = devices.touchGateway('gw_t22');
  return devices.ensureSensor({ mac, gatewayId: gw.id, label });
}
const wait = (ms = 3) => new Promise((r) => setTimeout(r, ms));

test('API lists sensors in the order they were added; a deleted sensor that is added again goes last', async () => {
  const a = (await as(admin, 'post', '/api/sensors', { name: 'A', mac: 'a4c138000a01' })).body.sensor;
  await wait();
  await as(admin, 'post', '/api/sensors', { name: 'B', mac: 'a4c138000a02' });
  expect(await names()).toEqual(['A', 'B']);
  addRaw(db, a.id, 1000, 25); // data => soft delete
  expect((await as(admin, 'delete', `/api/sensors/${a.id}`)).body.mode).toBe('soft');
  await wait();
  const again = await as(admin, 'post', '/api/sensors', { name: 'A', mac: 'a4c138000a01' });
  expect(again.status).toBe(201);
  expect(again.body.sensor.id).toBe(a.id);
  expect(await names()).toEqual(['B', 'A']);
});

test('a discovered sensor added by an admin goes to the end of the list', async () => {
  const x = hear('a4c138000b01');
  await wait();
  await as(admin, 'post', '/api/sensors', { name: 'B', mac: 'a4c138000b02' });
  await wait();
  await as(admin, 'patch', `/api/sensors/${x.id}`, { name: 'X', roomId: 1, state: 'active' });
  expect(await names()).toEqual(['B', 'X']);
});

test('delete -> heard again -> back in the discovered state (API) -> add again without wipe keeps the history', async () => {
  const a = (await as(admin, 'post', '/api/sensors', { name: 'A', mac: 'a4c138000c01', roomId: 1 })).body.sensor;
  addRaw(db, a.id, 1000, 25);
  addRaw(db, a.id, 2000, 26);
  addMinute(db, a.id, 60_000, 25);
  db.prepare("INSERT INTO gateways(topic, name, online) VALUES ('gw_old', 'gw_old', 1)").run();
  db.prepare('INSERT INTO sensor_gateways(sensor_id, gateway_id, rssi, last_seen) VALUES (?, 1, -60, 2000)').run(a.id);
  db.prepare("INSERT INTO calibration_sessions(sensor_id, started_at, status) VALUES (?, 1, 'applied')").run(a.id);
  db.prepare('UPDATE sensors SET offset_c = 0.7, calibrated_at = 5 WHERE id = ?').run(a.id);
  await as(admin, 'delete', `/api/sensors/${a.id}`);
  expect((await as(admin, 'get', '/api/sensors')).body.sensors).toEqual([]);

  hear('a4c138000c01', 'MI_C01');
  const found = (await as(admin, 'get', '/api/sensors')).body.sensors;
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ id: a.id, name: 'MI_C01', registered: 0, room_id: null, state: 'unassigned', deleted_at: null });
  // the history is still there and the add form is told about it
  const info = (await as(admin, 'get', '/api/sensors/history-info?mac=a4c138000c01')).body;
  expect(info).toMatchObject({ exists: true, sensorId: a.id, hasHistory: true, rawRows: 2, minuteRows: 1, gateways: 1, calibrations: 1, from: 1000, to: 60_000 });

  const keep = await as(admin, 'patch', `/api/sensors/${a.id}`, { name: 'A2', roomId: 1, state: 'active' });
  expect(keep.status).toBe(200);
  expect(count('readings_raw', a.id)).toBe(2);
  expect(audits('devices.sensor.wipe_history')).toHaveLength(0);
});

test('a first discovery has no "old" history to wipe even though its readings are stored', async () => {
  const x = hear('a4c138000b77');
  addRaw(db, x.id, Date.now(), 25);
  const info = (await as(admin, 'get', `/api/sensors/history-info?id=${x.id}`)).body;
  expect(info).toMatchObject({ exists: true, rawRows: 1, hasHistory: false });
  // once an admin adds it the flag is gone for good, even after it is deleted and heard again with no data
  await as(admin, 'patch', `/api/sensors/${x.id}`, { name: 'X', roomId: 1, state: 'active' });
  expect(db.prepare('SELECT old_history FROM sensors WHERE id = ?').get(x.id).old_history).toBe(0);
});

test('adding a rediscovered sensor WITH wipe deletes readings, 1m rows, gateway links and calibration; incidents stay; audited with counts', async () => {
  const a = (await as(admin, 'post', '/api/sensors', { name: 'A', mac: 'a4c138000d01', roomId: 1 })).body.sensor;
  addRaw(db, a.id, 1000, 25);
  addRaw(db, a.id, 2000, 26);
  addMinute(db, a.id, 60_000, 25);
  db.prepare("INSERT INTO gateways(topic, name, online) VALUES ('gw_old', 'gw_old', 1)").run();
  db.prepare('INSERT INTO sensor_gateways(sensor_id, gateway_id, rssi, last_seen) VALUES (?, 1, -60, 2000)').run(a.id);
  const sess = Number(db.prepare("INSERT INTO calibration_sessions(sensor_id, started_at, status) VALUES (?, 1, 'applied')").run(a.id).lastInsertRowid);
  db.prepare('INSERT INTO calibration_points(session_id, at, reference_temp, sensor_temp) VALUES (?, 1, 25, 25.5)').run(sess);
  db.prepare('UPDATE sensors SET offset_c = 0.7, calibrated_at = 5 WHERE id = ?').run(a.id);
  const inc = Number(db.prepare("INSERT INTO incidents(type, target_kind, target_id, state, opened_at, detail) VALUES ('temp_out_of_range', 'sensor', ?, 'resolved', 1, '{}')").run(a.id).lastInsertRowid);
  await as(admin, 'delete', `/api/sensors/${a.id}`);
  hear('a4c138000d01', 'MI_D01');
  addRaw(db, a.id, 99_999, 24); // what the gateway sent after the delete is part of the old history too

  const r = await as(admin, 'patch', `/api/sensors/${a.id}`, { name: 'A', roomId: 1, state: 'active', wipeHistory: true });
  expect(r.status).toBe(200);
  expect(r.body.sensor).toMatchObject({ registered: 1, room_id: 1, state: 'active', offset_c: 0, calibrated_at: null });
  for (const t of ['readings_raw', 'readings_1m', 'sensor_gateways']) expect(count(t, a.id)).toBe(0);
  expect(count('calibration_sessions', a.id)).toBe(0);
  expect(db.prepare('SELECT COUNT(*) AS n FROM calibration_points').get().n).toBe(0);
  expect(db.prepare('SELECT state FROM incidents WHERE id = ?').get(inc).state).toBe('resolved');
  const w = audits('devices.sensor.wipe_history');
  expect(w).toHaveLength(1);
  expect(w[0].detail).toMatchObject({ id: a.id, mac: 'a4c138000d01', rawRows: 3, minuteRows: 1, gateways: 1, calibrations: 1 });
});

test('POST (adding by MAC a deleted sensor) with wipeHistory wipes; a brand-new MAC has no history so the flag is a no-op', async () => {
  const a = (await as(admin, 'post', '/api/sensors', { name: 'A', mac: 'a4c138000e01' })).body.sensor;
  addRaw(db, a.id, 1000, 25);
  await as(admin, 'delete', `/api/sensors/${a.id}`);
  expect((await as(admin, 'get', '/api/sensors/history-info?mac=a4c138000e01')).body).toMatchObject({ exists: true, hasHistory: true, rawRows: 1 });
  const r = await as(admin, 'post', '/api/sensors', { name: 'A', mac: 'a4c138000e01', wipeHistory: true });
  expect(r.status).toBe(201);
  expect(count('readings_raw', a.id)).toBe(0);
  expect(audits('devices.sensor.wipe_history')[0].detail).toMatchObject({ id: a.id, rawRows: 1 });

  const fresh = (await as(admin, 'get', '/api/sensors/history-info?mac=a4c138000e99')).body;
  expect(fresh).toMatchObject({ exists: false, hasHistory: false });
  const n = await as(admin, 'post', '/api/sensors', { name: 'N', mac: 'a4c138000e99', wipeHistory: true });
  expect(n.status).toBe(201);
  expect(audits('devices.sensor.wipe_history')).toHaveLength(1); // nothing to wipe -> no second audit row
});

test('wipeHistory is refused for a sensor that is already added (only when adding)', async () => {
  const a = (await as(admin, 'post', '/api/sensors', { name: 'A', mac: 'a4c138000f01', roomId: 1 })).body.sensor;
  addRaw(db, a.id, 1000, 25);
  const r = await as(admin, 'patch', `/api/sensors/${a.id}`, { name: 'A', wipeHistory: true });
  expect(r.status).toBe(400);
  expect(count('readings_raw', a.id)).toBe(1);
});

test('wipeHistory on PATCH is refused for a first discovery (no old history), allowed for a rediscovered one', async () => {
  const x = hear('a4c138000f77');
  addRaw(db, x.id, 1000, 25);
  const r = await as(admin, 'patch', `/api/sensors/${x.id}`, { name: 'X', roomId: 1, state: 'active', wipeHistory: true });
  expect(r.status).toBe(400);
  expect(r.body.error).toBe('wipe_not_allowed');
  expect(count('readings_raw', x.id)).toBe(1);
  expect(db.prepare('SELECT registered FROM sensors WHERE id = ?').get(x.id).registered).toBe(0);
  // a deleted sensor heard again has old history -> allowed
  const a = (await as(admin, 'post', '/api/sensors', { name: 'A', mac: 'a4c138000f78', roomId: 1 })).body.sensor;
  addRaw(db, a.id, 1000, 25);
  await as(admin, 'delete', `/api/sensors/${a.id}`);
  hear('a4c138000f78');
  const ok = await as(admin, 'patch', `/api/sensors/${a.id}`, { name: 'A', roomId: 1, state: 'active', wipeHistory: true });
  expect(ok.status).toBe(200);
  expect(count('readings_raw', a.id)).toBe(0);
});

test('history-info and wipe are admin only; history-info validates its query', async () => {
  for (const cookie of [staff, viewer]) {
    expect((await as(cookie, 'get', '/api/sensors/history-info?mac=a4c138000a01')).status).toBe(403);
  }
  expect((await request(app).get('/api/sensors/history-info?mac=a4c138000a01')).status).toBe(401);
  expect((await as(admin, 'get', '/api/sensors/history-info')).status).toBe(400);
  expect((await as(admin, 'get', '/api/sensors/history-info?mac=zz')).status).toBe(400);
  const a = (await as(admin, 'post', '/api/sensors', { name: 'A', mac: 'a4c138000a09' })).body.sensor;
  expect((await as(admin, 'get', `/api/sensors/history-info?id=${a.id}`)).body).toMatchObject({ exists: true, sensorId: a.id, hasHistory: false });
  expect((await as(staff, 'post', '/api/sensors', { name: 'S', mac: 'a4c138000a08', wipeHistory: true })).status).toBe(403);
  expect((await as(viewer, 'patch', `/api/sensors/${a.id}`, { name: 'S', wipeHistory: true })).status).toBe(403);
});
