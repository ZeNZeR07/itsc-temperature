import { test, expect } from 'vitest';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { createEventBus } from '../../../src/core/eventBus.js';
import { createFakeClock } from '../../../src/core/clock.js';
import { createDevicesRepo } from '../../../src/modules/devices/repo.js';
import { idw, confidence } from '../../../src/modules/analysis/idw.js';
import { heatmapGrid } from '../../../src/modules/analysis/heatmap.js';
import { createEstimator } from '../../../src/modules/analysis/estimator.js';

test('idw interpolates between two points', () => {
  const pts = [{ x: 0, y: 0, value: 20 }, { x: 10, y: 0, value: 30 }];
  expect(idw(pts, { x: 5, y: 0 })).toBeCloseTo(25, 6);
  expect(idw(pts, { x: 2, y: 0 })).toBeLessThan(25);
});

test('idw returns the point value within 0.3 m and null for no points', () => {
  const pts = [{ x: 0, y: 0, value: 20 }, { x: 10, y: 0, value: 30 }];
  expect(idw(pts, { x: 0.1, y: 0 })).toBe(20);
  expect(idw([], { x: 1, y: 1 })).toBeNull();
});

test('confidence clamps 1 - d/6', () => {
  expect(confidence(0)).toBe(1);
  expect(confidence(3)).toBeCloseTo(0.5);
  expect(confidence(6)).toBe(0);
  expect(confidence(20)).toBe(0);
});

test('heatmap grid for the Co-Working room is 96 x 26', () => {
  const g = heatmapGrid([{ x: 6, y: 3, value: 24 }], { width_m: 23.88, depth_m: 6.31 });
  expect(g).toMatchObject({ cols: 96, rows: 26, cell: 0.25 });
  expect(g.values).toHaveLength(96 * 26);
  expect(g.values.every((v) => v === 24)).toBe(true);
  expect(heatmapGrid([], { width_m: 2, depth_m: 2 }).values.every((v) => v === null)).toBe(true);
});

function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const bus = createEventBus();
  const clock = createFakeClock(0);
  const devices = createDevicesRepo(db, { clock });
  const gw = devices.touchGateway('gw');
  const mk = (mac, x, y, state = 'active') => {
    const s = devices.ensureSensor({ mac, gatewayId: gw.id, label: mac });
    devices.updateSensor(s.id, { roomId: 1, x_m: x, y_m: y, state });
    return s;
  };
  const addMin = (sensorId, tsMin, avg) => db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, samples) VALUES (?,?,?,?,?,1)').run(tsMin, sensorId, avg, avg, avg);
  const events = [];
  bus.on('estimates.updated', (p) => events.push(p));
  const est = createEstimator({ db, bus, devices });
  return { db, bus, mk, addMin, events, est };
}

test('estimator writes an estimate per AC with confidence and emits estimates.updated', () => {
  const e = setup();
  const s1 = e.mk('a1', 6, 3.155);
  const s2 = e.mk('a2', 18, 3.155);
  e.addMin(s1.id, 60000, 24); e.addMin(s2.id, 60000, 26);
  e.est.onMinute({ tsMin: 60000 });
  const rows = e.db.prepare('SELECT * FROM ac_estimates_1m WHERE ts_min = 60000 ORDER BY ac_id').all();
  expect(rows).toHaveLength(4);
  // AC-1 at x=2.985 is 3.015 m from s1 -> confidence ~0.5
  expect(rows[0].confidence).toBeCloseTo(1 - 3.015 / 6, 2);
  expect(rows[0].est_temp).toBeGreaterThan(23.9);
  expect(rows[0].est_temp).toBeLessThan(25);
  expect(e.events).toEqual([{ roomId: 1, tsMin: 60000 }]);
});

test('estimator is idempotent per minute (REPLACE)', () => {
  const e = setup();
  const s = e.mk('a1', 6, 3);
  e.addMin(s.id, 60000, 24);
  e.est.onMinute({ tsMin: 60000 });
  e.est.onMinute({ tsMin: 60000 });
  expect(e.db.prepare('SELECT COUNT(*) c FROM ac_estimates_1m').get().c).toBe(4);
});

test('no sensor with data in the minute -> no rows, no event (Review Focus 4)', () => {
  const e = setup();
  const s = e.mk('a1', 6, 3);
  e.mk('a2', 12, 3, 'unassigned');
  e.addMin(s.id, 60000, 24);
  e.est.onMinute({ tsMin: 120000 }); // nothing aggregated for this minute
  expect(e.db.prepare('SELECT COUNT(*) c FROM ac_estimates_1m').get().c).toBe(0);
  expect(e.events).toHaveLength(0);
});

test('sensors without coordinates or not active are ignored; minute.closed triggers estimation', () => {
  const e = setup();
  const a = e.mk('a1', 6, 3);
  const b = e.mk('a2', 12, 3, 'disabled');
  e.addMin(a.id, 60000, 22); e.addMin(b.id, 60000, 40);
  e.est.start();
  e.bus.emit('minute.closed', { tsMin: 60000 });
  const rows = e.db.prepare('SELECT est_temp FROM ac_estimates_1m').all();
  expect(rows).toHaveLength(4);
  expect(rows.every((r) => r.est_temp === 22)).toBe(true);
  e.est.stop();
});

test('archived centre is skipped by the estimator (no rows, no event) even if a sensor still points at it', () => {
  const e = setup();
  const s = e.mk('a1', 6, 3);
  e.addMin(s.id, 60000, 24);
  e.db.prepare('UPDATE rooms SET archived_at = 1 WHERE id = 1').run();
  e.est.onMinute({ tsMin: 60000 });
  expect(e.db.prepare('SELECT COUNT(*) c FROM ac_estimates_1m').get().c).toBe(0);
  expect(e.events).toHaveLength(0);
});
