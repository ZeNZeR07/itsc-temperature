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

test('math: errors 0.4 and 0.6 -> meanError 0.5, suggestedOffset -0.5', () => {
  const r = computeCalibration([
    { reference_temp: 25.0, sensor_temp: 25.4 },
    { reference_temp: 26.0, sensor_temp: 26.6 },
  ]);
  expect(r).toEqual({ n: 2, meanError: 0.5, sd: 0.141, suggestedOffset: -0.5 });
});

test('math: sd is null for a single point, offset never -0', () => {
  const r = computeCalibration([{ reference_temp: 25, sensor_temp: 25 }]);
  expect(r.sd).toBeNull();
  expect(Object.is(r.suggestedOffset, 0)).toBe(true);
  expect(computeCalibration([]).n).toBe(0);
});

const NOW = 1_800_000_000_000;
let db, clock, devices, svc, sensorId;

beforeEach(() => {
  db = openDb(':memory:');
  runMigrations(db);
  clock = createFakeClock(NOW);
  devices = createDevicesRepo(db, { clock });
  svc = createCalibrationService({ db, devices, clock });
  const gw = devices.touchGateway('gw_1');
  sensorId = devices.ensureSensor({ mac: 'aa', gatewayId: gw.id, label: 'x' }).id;
});

const addRaw = (ts, raw) =>
  db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp) VALUES (?, ?, ?, ?)').run(ts, sensorId, raw, raw);

test('addPoint pairs the reference with the mean raw within ±60 s', () => {
  const s = svc.startSession(sensorId, null);
  addRaw(NOW - 30_000, 25.0);
  addRaw(NOW + 30_000, 26.0);
  addRaw(NOW - 90_000, 99); // outside the window
  const p = svc.addPoint(s.id, 25.0);
  expect(p.sensor_temp).toBe(25.5);
  expect(p.at).toBe(NOW);
});

test('addPoint without data throws no_sensor_data; closed session throws session_not_open', () => {
  const s = svc.startSession(sensorId, null);
  expect(() => svc.addPoint(s.id, 25)).toThrow('no_sensor_data');
  svc.discard(s.id);
  expect(() => svc.addPoint(s.id, 25)).toThrow('session_not_open');
  expect(() => svc.startSession(9999, null)).toThrow('not_found');
});

function fillPoints(sessionId, n, err = 0.5) {
  for (let i = 0; i < n; i++) {
    const at = NOW + i * 600_000;
    addRaw(at, 25 + err);
    svc.addPoint(sessionId, 25, at);
  }
}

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
      const at = Date.now() + i;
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
