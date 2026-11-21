import { test, expect } from 'vitest';
import { makePipelineApp } from './pipelineHelpers.js';
import { createEstimator } from '../../src/modules/analysis/estimator.js';
import { addRaw } from './helpers.js';

const MIN = 60000;
const DAY = 24 * 60 * MIN;

async function setup() {
  const e = await makePipelineApp();
  e.services.devices.updateSensor(e.sensor.id, { x_m: 3, y_m: 3 });
  const estimator = createEstimator({ db: e.db, bus: e.bus, devices: e.services.devices });
  const tsMin = e.clock.now() - MIN;
  const acs = e.services.devices.listAcUnits(1);
  const get = (role, url) => e.as(role)(e.request().get(url));
  const online = (temp = 24) => {
    addRaw(e.db, e.sensor.id, e.clock.now() - 10000, temp);
    e.db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, samples) VALUES (?,?,?,?,?,1)')
      .run(tsMin, e.sensor.id, temp, temp, temp);
    estimator.onMinute({ tsMin });
  };
  const incident = (type, kind, targetId, ageMs, detail = {}, state = 'resolved') =>
    e.db.prepare('INSERT INTO incidents(type, target_kind, target_id, state, opened_at, detail) VALUES (?,?,?,?,?,?)')
      .run(type, kind, targetId, state, e.clock.now() - ageMs, JSON.stringify(detail));
  return { ...e, acs, get, online, incident, url: (id) => `/api/ac-units/${id}/stats` };
}

test('needs a login but any role may read; unknown / invalid id answer 404 / 400', async () => {
  const e = await setup();
  expect((await e.request().get(e.url(e.acs[0].id))).status).toBe(401);
  for (const role of ['viewer', 'staff', 'admin']) expect((await e.get(role, e.url(e.acs[0].id))).status).toBe(200);
  expect((await e.get('viewer', e.url(9999))).status).toBe(404);
  expect((await e.get('viewer', '/api/ac-units/abc/stats')).status).toBe(400);
});

test('returns the AC, its position, nearest sensors (closest first) and the estimate — never a confidence figure', async () => {
  const e = await setup();
  e.online(24);
  const ac = e.acs[0];
  const res = await e.get('viewer', e.url(ac.id));
  expect(res.body).toMatchObject({
    acId: ac.id, code: ac.code, name: ac.name, roomId: 1, x_m: ac.x_m, y_m: ac.y_m,
    estimate: { est_temp: 24, enough: true }, reason: null,
  });
  expect(res.body).toMatchObject({ kind: 'cassette', facing_deg: null, mount_height_m: null });
  expect(res.body.roomName).toEqual(expect.any(String));
  expect(res.body.nearestSensors).toEqual([
    { sensorId: e.sensor.id, name: 'โต๊ะกลาง', distance_m: expect.any(Number), online: true, neverReported: false, temp: 24, simulated: false },
  ]);
  expect(JSON.stringify(res.body)).not.toMatch(/confidence/i);
});

test('g5-sim-mac: a nearest sensor with a 02:51:4d MAC is flagged simulated (flag only, never the MAC)', async () => {
  const e = await setup();
  e.online(24);
  e.db.prepare('UPDATE sensors SET mac = ? WHERE id = ?').run('02514d000001', e.sensor.id);
  const res = await e.get('viewer', e.url(e.acs[0].id));
  expect(res.body.nearestSensors[0]).toMatchObject({ sensorId: e.sensor.id, simulated: true });
  expect(JSON.stringify(res.body)).not.toMatch(/02514d|02:51:4d/i);
});

test('nearest sensors are limited to 3 and sorted by distance', async () => {
  const e = await setup();
  e.online(24);
  const add = (mac, x) => Number(e.db.prepare("INSERT INTO sensors(mac, name, room_id, x_m, y_m, state) VALUES (?,?,1,?,3,'active')").run(mac, mac, x).lastInsertRowid);
  add('m1', 1); add('m2', 2); add('m3', 20);
  const ac = e.acs[0];
  const { nearestSensors } = (await e.get('viewer', e.url(ac.id))).body;
  expect(nearestSensors).toHaveLength(3);
  const d = nearestSensors.map((s) => s.distance_m);
  expect(d).toEqual([...d].sort((a, b) => a - b));
});

test('reason no_sensors: the room has no placed sensor → no estimate', async () => {
  const e = await setup();
  e.services.devices.updateSensor(e.sensor.id, { x_m: null, y_m: null });
  const res = await e.get('viewer', e.url(e.acs[0].id));
  expect(res.body).toMatchObject({ estimate: null, reason: 'no_sensors', nearestSensors: [] });
});

test('reason no_online_sensors: sensors are placed but none reported recently', async () => {
  const e = await setup();
  const res = await e.get('viewer', e.url(e.acs[0].id));
  expect(res.body).toMatchObject({ estimate: null, reason: 'no_online_sensors' });
  expect(res.body.nearestSensors[0]).toMatchObject({ online: false, temp: null });
});

test('reason too_far: online sensors exist but the AC is too far from all of them — estimate withheld', async () => {
  const e = await setup(); // the only sensor is at x=3 m; the last AC is far away
  e.online(24);
  const far = e.acs[e.acs.length - 1];
  const res = await e.get('viewer', e.url(far.id));
  expect(res.body).toMatchObject({ estimate: null, reason: 'too_far' });
});

test('reason no_estimate: online sensors but no fresh estimate yet', async () => {
  const e = await setup();
  addRaw(e.db, e.sensor.id, e.clock.now() - 10000, 24);
  const res = await e.get('viewer', e.url(e.acs[0].id));
  expect(res.body).toMatchObject({ estimate: null, reason: 'no_estimate' });
});

test('incident counts for 7 / 30 days and the latest incidents, only for this AC (ac, or listed in an ac_zone)', async () => {
  const e = await setup();
  const [a1, a2] = e.acs;
  e.incident('ac_zone_hotter', 'ac', a1.id, 1 * DAY);
  e.incident('ac_baseline_dev', 'ac', a1.id, 6 * DAY);
  e.incident('ac_slow_cooldown', 'ac', a1.id, 20 * DAY, {}, 'open');
  e.incident('ac_zone_hotter', 'ac', a1.id, 40 * DAY); // older than 30 days
  e.incident('ac_zone_hotter', 'ac_zone', a1.id, 2 * DAY, { acIds: [a1.id, a2.id] });
  e.incident('ac_zone_hotter', 'ac', a2.id, 2 * DAY); // other AC
  e.incident('temp_out_of_range', 'sensor', a1.id, 1 * DAY); // same numeric id but a sensor
  const r1 = (await e.get('viewer', e.url(a1.id))).body.incidents;
  expect(r1.count7d).toBe(3);
  expect(r1.count30d).toBe(4);
  expect(r1.latest.map((i) => i.type)).toEqual(['ac_zone_hotter', 'ac_zone_hotter', 'ac_baseline_dev', 'ac_slow_cooldown', 'ac_zone_hotter']);
  expect(r1.latest[0]).toMatchObject({ id: expect.any(Number), state: 'resolved', opened_at: e.clock.now() - 1 * DAY });
  // a2 is in the ac_zone incident of a1 plus its own
  const r2 = (await e.get('viewer', e.url(a2.id))).body.incidents;
  expect([r2.count7d, r2.count30d]).toEqual([2, 2]);
});

test('an AC without incidents has zero counts and an empty list', async () => {
  const e = await setup();
  const res = await e.get('viewer', e.url(e.acs[0].id));
  expect(res.body.incidents).toEqual({ count7d: 0, count30d: 0, latest: [] });
});

test('g4: a nearby sensor that never reported is flagged neverReported (not just offline)', async () => {
  const e = await setup();
  e.online(24);
  e.db.prepare("INSERT INTO sensors(mac, name, room_id, x_m, y_m, state) VALUES ('nn', 'ใหม่', 1, 1, 3, 'active')").run();
  const near = (await e.get('viewer', e.url(e.acs[0].id))).body.nearestSensors;
  expect(near.find((s) => s.name === 'ใหม่')).toMatchObject({ online: false, neverReported: true, temp: null });
});
