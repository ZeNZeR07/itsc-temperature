import { test, expect } from 'vitest';
import { makePipelineApp } from './pipelineHelpers.js';
import { createEstimator } from '../../src/modules/analysis/estimator.js';

const MIN = 60000;

async function setup() {
  const e = await makePipelineApp();
  const { devices } = e.services;
  devices.updateSensor(e.sensor.id, { x_m: 3, y_m: 3 });
  const addMin = (sensorId, tsMin, avg) => e.db
    .prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, samples) VALUES (?,?,?,?,?,1)')
    .run(tsMin, sensorId, avg, avg, avg);
  const estimator = createEstimator({ db: e.db, bus: e.bus, devices });
  const tsMin = e.clock.now() - MIN; // fake clock starts on a whole minute
  const get = (role, url) => e.as(role)(e.request().get(url));
  return { ...e, addMin, estimator, tsMin, get };
}

test('both endpoints need a login but any role may read', async () => {
  const e = await setup();
  expect((await e.request().get('/api/rooms/1/estimates/latest')).status).toBe(401);
  expect((await e.request().get('/api/rooms/1/heatmap')).status).toBe(401);
  for (const role of ['viewer', 'staff', 'admin']) {
    expect((await e.get(role, '/api/rooms/1/estimates/latest')).status).toBe(200);
    expect((await e.get(role, '/api/rooms/1/heatmap')).status).toBe(200);
  }
});

test('estimates/latest returns the newest minute with one entry per active AC', async () => {
  const e = await setup();
  e.addMin(e.sensor.id, e.tsMin - MIN, 22);
  e.addMin(e.sensor.id, e.tsMin, 24);
  e.estimator.onMinute({ tsMin: e.tsMin - MIN });
  e.estimator.onMinute({ tsMin: e.tsMin });
  const res = await e.get('viewer', '/api/rooms/1/estimates/latest');
  expect(res.body.tsMin).toBe(e.tsMin);
  const acs = e.services.devices.listAcUnits(1);
  expect(res.body.acUnits).toHaveLength(acs.length);
  expect(res.body.acUnits[0]).toEqual({
    acId: acs[0].id, code: acs[0].code, name: acs[0].name, x_m: acs[0].x_m, y_m: acs[0].y_m,
    est_temp: 24, confidence: expect.any(Number), enough: true,
  });
  expect(res.body.acUnits.every((a) => a.est_temp === 24 && a.confidence >= 0 && a.confidence <= 1)).toBe(true);
});

test('estimates/latest marks an AC too far from every sensor as not enough data (rules min_confidence)', async () => {
  const e = await setup(); // the only sensor sits at x=3 m: next to AC-1, ~6 m or more from the others
  e.addMin(e.sensor.id, e.tsMin, 24);
  e.estimator.onMinute({ tsMin: e.tsMin });
  let acs = (await e.get('viewer', '/api/rooms/1/estimates/latest')).body.acUnits;
  expect(acs.map((a) => a.enough)).toEqual([true, false, false, false]);
  // Lowest min_confidence of the AC rules decides: if any AC rule would still use the estimate, show a number.
  const setMin = (key, v) => {
    const row = e.db.prepare('SELECT params FROM alert_rules WHERE rule_key = ?').get(key);
    e.db.prepare('UPDATE alert_rules SET params = ? WHERE rule_key = ?').run(JSON.stringify({ ...JSON.parse(row.params), min_confidence: v }), key);
  };
  setMin('ac_baseline_dev', 0);
  acs = (await e.get('viewer', '/api/rooms/1/estimates/latest')).body.acUnits;
  expect(acs.every((a) => a.enough)).toBe(true);
});

test('Review Focus 4: a room with no sensor data has no estimates (not 0 °C)', async () => {
  const e = await setup();
  e.estimator.onMinute({ tsMin: e.tsMin }); // no readings_1m rows → estimator writes nothing
  const res = await e.get('viewer', '/api/rooms/1/estimates/latest');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ tsMin: null, acUnits: [] });
});

test('Review Focus 4: estimates older than 5 minutes are stale and reported as no data', async () => {
  const e = await setup();
  e.addMin(e.sensor.id, e.tsMin, 24);
  e.estimator.onMinute({ tsMin: e.tsMin });
  expect((await e.get('viewer', '/api/rooms/1/estimates/latest')).body.acUnits.length).toBeGreaterThan(0);
  await e.clock.advance(10 * MIN); // sensors went silent, nothing newer was written
  expect((await e.get('viewer', '/api/rooms/1/estimates/latest')).body).toEqual({ tsMin: null, acUnits: [] });
});

test('heatmap returns the latest minute as a 96 x 26 grid of IDW values', async () => {
  const e = await setup();
  e.addMin(e.sensor.id, e.tsMin - MIN, 20);
  e.addMin(e.sensor.id, e.tsMin, 25);
  const res = await e.get('viewer', '/api/rooms/1/heatmap');
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ tsMin: e.tsMin, cols: 96, rows: 26, cell: 0.25 });
  expect(res.body.values).toHaveLength(96 * 26);
  expect(res.body.values.every((v) => v === 25)).toBe(true);
});

test('heatmap?ts= picks that minute, flooring to the minute boundary', async () => {
  const e = await setup();
  e.addMin(e.sensor.id, e.tsMin - MIN, 20);
  e.addMin(e.sensor.id, e.tsMin, 25);
  const res = await e.get('viewer', `/api/rooms/1/heatmap?ts=${e.tsMin - MIN + 30000}`);
  expect(res.body.tsMin).toBe(e.tsMin - MIN);
  expect(res.body.values.every((v) => v === 20)).toBe(true);
});

test('Review Focus 4: heatmap with no data has all-null values, never 0', async () => {
  const e = await setup();
  const latest = await e.get('viewer', '/api/rooms/1/heatmap');
  expect(latest.body.tsMin).toBeNull();
  expect(latest.body.values).toHaveLength(96 * 26);
  expect(latest.body.values.every((v) => v === null)).toBe(true);
  const at = await e.get('viewer', `/api/rooms/1/heatmap?ts=${e.tsMin}`);
  expect(at.body.values.every((v) => v === null)).toBe(true);
});

test('heatmap ignores inactive sensors and sensors without coordinates', async () => {
  const e = await setup();
  const gw = e.services.devices.touchGateway('gw');
  const nocoord = e.services.devices.ensureSensor({ mac: 'b4c1384167e1', gatewayId: gw.id, label: 'ไม่มีพิกัด' });
  e.services.devices.updateSensor(nocoord.id, { roomId: 1, state: 'active' });
  e.addMin(nocoord.id, e.tsMin, 99);
  e.addMin(e.sensor.id, e.tsMin, 25);
  e.services.devices.updateSensor(e.sensor.id, { state: 'disabled' });
  const res = await e.get('viewer', '/api/rooms/1/heatmap');
  expect(res.body.tsMin).toBeNull();
  expect(res.body.values.every((v) => v === null)).toBe(true);
});

test('unknown room → 404; bad id or ts → 400', async () => {
  const e = await setup();
  expect((await e.get('viewer', '/api/rooms/99/estimates/latest')).status).toBe(404);
  expect((await e.get('viewer', '/api/rooms/99/heatmap')).status).toBe(404);
  expect((await e.get('viewer', '/api/rooms/abc/heatmap')).status).toBe(400);
  expect((await e.get('viewer', '/api/rooms/1/heatmap?ts=abc')).status).toBe(400);
});
