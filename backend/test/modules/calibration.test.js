import { test, expect, beforeEach, afterEach, vi } from 'vitest';
import net from 'node:net';
import fs from 'node:fs';
import mqtt from 'mqtt';
import { Aedes } from 'aedes';
import { openDb, runMigrations } from '../../src/core/db.js';
import { createFakeClock, systemClock } from '../../src/core/clock.js';
import { createEventBus } from '../../src/core/eventBus.js';
import { createDevicesRepo } from '../../src/modules/devices/repo.js';
import { createIngestService } from '../../src/modules/ingest/service.js';
import { computeCalibration } from '../../src/modules/calibration/math.js';
import { createCalibrationService } from '../../src/modules/calibration/service.js';
import { createAuditLog } from '../../src/modules/audit/log.js';

test('math: errors 0.4 and 0.6 -> meanError 0.5, suggestedOffset -0.5', () => {
  const r = computeCalibration([
    { reference_temp: 25.0, sensor_temp: 25.4 },
    { reference_temp: 26.0, sensor_temp: 26.6 },
  ]);
  expect(r).toEqual({ n: 2, meanError: 0.5, sd: 0.141, suggestedOffset: -0.5, spread: 0.2 });
});

test('math: sd is null for a single point, offset never -0', () => {
  const r = computeCalibration([{ reference_temp: 25, sensor_temp: 25 }]);
  expect(r.sd).toBeNull();
  expect(r.spread).toBeNull(); // one point has no spread (the history table shows "-" too)
  expect(Object.is(r.suggestedOffset, 0)).toBe(true);
  expect(computeCalibration([]).n).toBe(0);
});

const NOW = 1_800_000_000_000;
let db, clock, devices, svc, sensorId, audit;

beforeEach(() => {
  db = openDb(':memory:');
  runMigrations(db);
  clock = createFakeClock(NOW);
  devices = createDevicesRepo(db, { clock });
  audit = createAuditLog(db);
  svc = createCalibrationService({ db, devices, clock, audit });
  const gw = devices.touchGateway('gw_1');
  sensorId = devices.ensureSensor({ mac: 'aa', gatewayId: gw.id, label: 'x' }).id;
});

const addRaw = (ts, raw) =>
  db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp) VALUES (?, ?, ?, ?)').run(ts, sensorId, raw, raw);

test('addPoint stores the mean of the raw readings of the last 3 minutes (readings after the point do not count)', () => {
  const s = svc.startSession(sensorId, null);
  addRaw(NOW - 150_000, 25.0);
  addRaw(NOW - 30_000, 26.0);
  addRaw(NOW + 30_000, 99); // after the point
  addRaw(NOW - 200_000, 99); // older than 3 minutes
  const p = svc.addPoint(s.id, 25.0);
  expect(p.sensor_temp).toBe(25.5);
  expect(p.at).toBe(NOW);
});

test('addPoint falls back to the latest raw reading (<= 10 min old) when the last 3 minutes are empty', () => {
  const s = svc.startSession(sensorId, null);
  addRaw(NOW - 20 * 60_000, 99); // too old to be of use
  addRaw(NOW - 6 * 60_000, 24.0);
  addRaw(NOW - 5 * 60_000, 24.4);
  expect(svc.addPoint(s.id, 24).sensor_temp).toBe(24.4);
});

test('addPoint without data throws no_sensor_data; closed session throws session_not_open', () => {
  const s = svc.startSession(sensorId, null);
  expect(() => svc.addPoint(s.id, 25)).toThrow('no_sensor_data');
  svc.discard(s.id);
  expect(() => svc.addPoint(s.id, 25)).toThrow('session_not_open');
  expect(() => svc.startSession(9999, null)).toThrow('not_found');
});

let filled = 0; // ten-minute spacing: points continue where the previous call stopped
function fillPoints(sessionId, n, err = 0.5) {
  for (let i = 0; i < n; i++) {
    const at = NOW + filled++ * 600_000;
    addRaw(at, 25 + err);
    svc.addPoint(sessionId, 25, at);
  }
}
beforeEach(() => { filled = 0; });

test('apply with 4 points -> not_enough_points; with 5 sets sensor offset', () => {
  const s = svc.startSession(sensorId, null);
  fillPoints(s.id, 4);
  expect(() => svc.apply(s.id, 1)).toThrow('not_enough_points');
  expect(devices.getSensor(sensorId).offset_c).toBe(0);
  fillPoints(s.id, 1);
  const applied = svc.apply(s.id, 1);
  expect(applied.status).toBe('applied');
  expect(applied.result_offset).toBe(-0.5);
  const sensor = devices.getSensor(sensorId);
  expect(sensor.offset_c).toBe(-0.5);
  expect(sensor.calibrated_at).toBe(NOW);
  expect(() => svc.apply(s.id, 1)).toThrow('session_not_open');
  expect(svc.listSessions(sensorId)).toHaveLength(1);
  expect(svc.getSession(s.id).result.n).toBe(5);
});

// --- integration with ingest (Task 3): the next reading is corrected with the applied offset ---
const fixture = fs.readFileSync(new URL('../fixtures/tasmota-sensor.json', import.meta.url), 'utf8');
const silent = { info() {}, warn() {}, error() {}, debug() {} };

test('integration: reading after apply is corrected by the new offset', async () => {
  const aedes = await Aedes.createBroker();
  const server = net.createServer(aedes.handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `mqtt://127.0.0.1:${server.address().port}`;
  const idb = openDb(':memory:');
  runMigrations(idb);
  const bus = createEventBus();
  const idevices = createDevicesRepo(idb, { clock: systemClock });
  const isvc = createCalibrationService({ db: idb, devices: idevices, clock: systemClock });
  const got = [];
  bus.on('reading.corrected', (p) => got.push(p));
  const ingest = createIngestService({ config: { mqttUrl: url }, devices: idevices, bus, clock: systemClock, logger: silent });
  await ingest.start();
  const pub = await mqtt.connectAsync(url);
  try {
    await pub.publishAsync('tele/gw_1/SENSOR', fixture);
    await vi.waitFor(() => expect(got).toHaveLength(2));
    const first = got.find((e) => e.mac === 'a4c1384167e1');
    expect(first.temp).toBe(first.temp_raw);

    const session = isvc.startSession(first.sensorId, null);
    for (let i = 0; i < 5; i++) {
      const at = Date.now() + i * 600_000;
      idb.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp) VALUES (?, ?, ?, ?)').run(at, first.sensorId, first.temp_raw + 0.4, first.temp_raw + 0.4);
      isvc.addPoint(session.id, first.temp_raw, at);
    }
    isvc.apply(session.id, null);

    got.length = 0;
    // a new measurement (an identical repeat inside the dedupe window would be dropped)
    const again = JSON.parse(fixture);
    for (const v of Object.values(again)) if (v && typeof v === 'object') v.Temperature += 0.1;
    await pub.publishAsync('tele/gw_1/SENSOR', JSON.stringify(again));
    await vi.waitFor(() => expect(got).toHaveLength(2));
    const next = got.find((e) => e.mac === 'a4c1384167e1');
    expect(next.temp).toBe(Math.round((next.temp_raw - 0.4) * 100) / 100);
  } finally {
    await pub.endAsync();
    await ingest.stop();
    await new Promise((r) => aedes.close(r));
    await new Promise((r) => server.close(r));
  }
});

test('startSession on a soft-deleted sensor is not_found', () => {
  db.prepare('UPDATE sensors SET deleted_at = ? WHERE id = ?').run(NOW, sensorId);
  expect(() => svc.startSession(sensorId, null)).toThrow('not_found');
});

test('startSession reuses the sensor\'s open session instead of piling up another', () => {
  const a = svc.startSession(sensorId, null);
  const b = svc.startSession(sensorId, null);
  expect(b.id).toBe(a.id);
  expect(svc.listSessions(sensorId)).toHaveLength(1);
  svc.discard(a.id);
  const c = svc.startSession(sensorId, null);
  expect(c.id).not.toBe(a.id);
  // another sensor is independent
  const gw = devices.touchGateway('gw_1');
  const other = devices.ensureSensor({ mac: 'bb', gatewayId: gw.id, label: 'y' }).id;
  expect(svc.startSession(other, null).id).not.toBe(c.id);
});

test('resetOffset puts the sensor back to raw, closes open sessions as discarded, keeps applied history', () => {
  const s = svc.startSession(sensorId, null);
  fillPoints(s.id, 5);
  svc.apply(s.id, 1);
  expect(devices.getSensor(sensorId).offset_c).toBe(-0.5);
  const open = svc.startSession(sensorId, null);
  const r = svc.resetOffset(sensorId);
  expect(r.previousOffset).toBe(-0.5);
  expect(r.discardedSessions).toBe(1);
  const sensor = devices.getSensor(sensorId);
  expect(sensor.offset_c).toBe(0);
  expect(sensor.calibrated_at).toBeNull();
  expect(svc.getSession(open.id).status).toBe('discarded');
  expect(svc.getSession(s.id).status).toBe('applied'); // history is not rewritten
  expect(() => svc.resetOffset(9999)).toThrow('not_found');
});

// --- g8-calibration-flow ---
const MIN = 60_000;
const DAY = 24 * 3600_000;
const sessionStatus = (id) => db.prepare('SELECT status FROM calibration_sessions WHERE id = ?').get(id).status;
const discardAudits = () => db.prepare("SELECT user_id, detail FROM audit_log WHERE action = 'calibration.discard' ORDER BY id").all().map((r) => ({ userId: r.user_id, ...JSON.parse(r.detail) }));
const rawSession = (sid, startedAt) => Number(db.prepare('INSERT INTO calibration_sessions(sensor_id, started_by, started_at) VALUES (?, NULL, ?)').run(sid, startedAt).lastInsertRowid);

test('points must be at least 5 minutes apart: too_soon with the seconds left', () => {
  const s = svc.startSession(sensorId, null);
  addRaw(NOW, 25);
  svc.addPoint(s.id, 25, NOW);
  let err;
  try { svc.addPoint(s.id, 25, NOW + 3 * MIN + 40_000); } catch (e) { err = e; }
  expect(err.message).toBe('too_soon');
  expect(err.secondsLeft).toBe(80);
  addRaw(NOW + 5 * MIN, 25);
  expect(svc.addPoint(s.id, 25, NOW + 5 * MIN).at).toBe(NOW + 5 * MIN);
});

test('getSession says how long until the next point may be saved', () => {
  const s = svc.startSession(sensorId, null);
  expect(svc.getSession(s.id).nextPointInMs).toBe(0);
  addRaw(NOW, 25);
  svc.addPoint(s.id, 25);
  expect(svc.getSession(s.id).nextPointInMs).toBe(5 * MIN);
  return clock.advance(2 * MIN).then(() => expect(svc.getSession(s.id).nextPointInMs).toBe(3 * MIN));
});

test('cleanup: an EMPTY open session older than 24 h is discarded with an audit; a younger one stays', () => {
  const old = rawSession(sensorId, NOW - DAY - MIN);
  expect(svc.cleanup(sensorId)).toBe(1);
  expect(sessionStatus(old)).toBe('discarded');
  expect(discardAudits()).toEqual([{ userId: null, sessionId: old, sensorId, reason: 'auto: ว่างเกิน 24 ชม.' }]);

  const fresh = rawSession(sensorId, NOW - DAY + 10 * MIN);
  expect(svc.cleanup(sensorId)).toBe(0);
  expect(sessionStatus(fresh)).toBe('open');
});

test('cleanup never discards a session that has points, however old', () => {
  const old = rawSession(sensorId, NOW - 3 * DAY);
  db.prepare('INSERT INTO calibration_points(session_id, at, reference_temp, sensor_temp) VALUES (?, ?, 25, 25.4)').run(old, NOW - 3 * DAY + MIN);
  expect(svc.cleanup()).toBe(0);
  expect(sessionStatus(old)).toBe('open');
});

test('cleanup: several open sessions of one sensor -> the newest stays, older EMPTY ones are discarded (older ones with points stay)', () => {
  const a = rawSession(sensorId, NOW - 3 * MIN);
  const b = rawSession(sensorId, NOW - 2 * MIN);
  const withPoints = rawSession(sensorId, NOW - 4 * MIN);
  db.prepare('INSERT INTO calibration_points(session_id, at, reference_temp, sensor_temp) VALUES (?, ?, 25, 25.4)').run(withPoints, NOW - 3 * MIN);
  const newest = rawSession(sensorId, NOW - MIN);
  expect(svc.cleanup(sensorId)).toBe(2);
  expect([a, b].map(sessionStatus)).toEqual(['discarded', 'discarded']);
  expect(sessionStatus(withPoints)).toBe('open');
  expect(sessionStatus(newest)).toBe('open');
  expect(discardAudits().map((d) => d.reason)).toEqual(['auto: ซ้ำ — มีรอบใหม่กว่าที่ยังเปิดอยู่', 'auto: ซ้ำ — มีรอบใหม่กว่าที่ยังเปิดอยู่']);
  // another sensor is untouched
  const gw = devices.touchGateway('gw_1');
  const other = devices.ensureSensor({ mac: 'bb', gatewayId: gw.id, label: 'y' }).id;
  const o = rawSession(other, NOW - MIN);
  expect(svc.cleanup(sensorId)).toBe(0);
  expect(sessionStatus(o)).toBe('open');
});

test('cleanup runs before reading and starting: listSessions / findOpenSession / startSession see the cleaned state', () => {
  const old = rawSession(sensorId, NOW - 2 * DAY);
  expect(svc.listSessions(sensorId).find((s) => s.id === old).status).toBe('discarded');
  const old2 = rawSession(sensorId, NOW - 2 * DAY);
  const fresh = svc.startSession(sensorId, null);
  expect(fresh.id).not.toBe(old2);
  expect(sessionStatus(old2)).toBe('discarded');
});

test('listSessions adds who/points/duration/swing and the reset that undid an applied round', () => {
  const gw = devices.touchGateway('gw_1');
  const u = db.prepare("INSERT INTO users(username, display_name, password_hash, role) VALUES ('boss', 'boss', 'x', 'admin')").run().lastInsertRowid;
  const s = svc.startSession(sensorId, Number(u));
  // errors +0.3, +0.5, +0.4, +0.6, +0.4 -> swing = (0.6 - 0.3) / 2 = 0.15
  [0.3, 0.5, 0.4, 0.6, 0.4].forEach((e, i) => {
    const at = NOW + i * 6 * MIN;
    addRaw(at, 25 + e);
    svc.addPoint(s.id, 25, at);
  });
  svc.apply(s.id, Number(u));
  audit.write({ userId: Number(u), action: 'calibration.apply', detail: { sessionId: s.id, sensorId, offset: -0.44 } });
  db.prepare('UPDATE audit_log SET at = ?').run(NOW + 30 * MIN); // the audit log stamps real time; this test lives on the fake clock
  let row = svc.listSessions(sensorId)[0];
  expect(row).toMatchObject({ id: s.id, started_by_username: 'boss', point_count: 5, span_ms: 24 * MIN, error_swing: 0.15, reset_at: null, reset_by_username: null });
  audit.write({ userId: Number(u), action: 'calibration.reset', detail: { sensorId, previousOffset: -0.44 } });
  db.prepare("UPDATE audit_log SET at = ? WHERE action = 'calibration.reset'").run(NOW + 40 * MIN);
  row = svc.listSessions(sensorId)[0];
  expect(row.reset_at).toBeGreaterThan(0);
  expect(row.reset_by_username).toBe('boss');
  expect(gw).toBeTruthy();
});

test('live: 3-minute raw average, sample count and latest reading of the sensor', () => {
  expect(svc.live(sensorId)).toEqual({ avg: null, n: 0, latestTs: null, latestRaw: null });
  addRaw(NOW - 10 * MIN, 30);
  addRaw(NOW - 2 * MIN, 24);
  addRaw(NOW - MIN, 25);
  expect(svc.live(sensorId)).toEqual({ avg: 24.5, n: 2, latestTs: NOW - MIN, latestRaw: 25 });
  expect(() => svc.live(9999)).toThrow('not_found');
});

test('history is newest-start first (started_at DESC, then id), not by id', () => {
  const later = rawSession(sensorId, NOW - 3 * 60 * MIN); // lower id but started later than the next one
  db.prepare("UPDATE calibration_sessions SET status = 'discarded'").run();
  const earlier = rawSession(sensorId, NOW - 5 * 60 * MIN);
  db.prepare("UPDATE calibration_sessions SET status = 'discarded'").run();
  expect(svc.listSessions(sensorId).map((x) => x.id)).toEqual([later, earlier]);
  expect(svc.listSessions().map((x) => x.id)).toEqual([later, earlier]);
});

test('a reset is matched to its round only when the apply audit is not older than the round (session ids get reused)', () => {
  // an old audit pair from a previous life of id 1 (history was wiped, ids restart)
  audit.write({ userId: null, ip: null, action: 'calibration.apply', detail: { sessionId: 1, sensorId, offset: -1 } });
  audit.write({ userId: null, ip: null, action: 'calibration.reset', detail: { sensorId, previousOffset: -1, discardedSessions: 1 } });
  db.prepare('UPDATE audit_log SET at = ?').run(NOW - 10 * DAY);
  const id = rawSession(sensorId, NOW - 60 * MIN);
  expect(id).toBe(1);
  db.prepare("UPDATE calibration_sessions SET status = 'applied', result_offset = -0.5, result_error = 0.5, started_at = ? WHERE id = ?").run(NOW - 60 * MIN, id);
  const r = svc.listSessions(sensorId).find((x) => x.id === id);
  expect(r.reset_at).toBeNull();
});
