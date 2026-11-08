import { test, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { makeApp, seedUsers, loginCookie, addSensor, addRaw } from './helpers.js';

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
const openIncident = (type, kind, id, detail = {}) => Number(db.prepare("INSERT INTO incidents(type, target_kind, target_id, state, opened_at, detail) VALUES (?, ?, ?, 'open', 1, ?)")
  .run(type, kind, id, JSON.stringify(detail)).lastInsertRowid);
const stateOf = (id) => db.prepare('SELECT state FROM incidents WHERE id = ?').get(id).state;

test('PATCH state disabled keeps room + position, closes incidents, audits; enabling restores', async () => {
  const sid = addSensor(db, { mac: 'aa01', name: 'ประตู', x: 4, y: 2 });
  const inc = openIncident('sensor_offline', 'sensor', sid, { roomId: 1 });
  const r = await as(admin, 'patch', `/api/sensors/${sid}`, { state: 'disabled' });
  expect(r.status).toBe(200);
  expect(r.body.sensor).toMatchObject({ state: 'disabled', room_id: 1, x_m: 4, y_m: 2 });
  expect(stateOf(inc)).toBe('resolved');
  expect(audits('devices.sensor.update')[0].detail).toMatchObject({ id: sid, fields: ['state'], closedIncidents: [inc] });
  const on = await as(admin, 'patch', `/api/sensors/${sid}`, { state: 'active' });
  expect(on.body.sensor).toMatchObject({ state: 'active', room_id: 1, x_m: 4, y_m: 2 });
});

test('moving a sensor out of its centre closes its incidents', async () => {
  const sid = addSensor(db, { mac: 'aa02' });
  const inc = openIncident('temp_out_of_range', 'sensor', sid, { roomId: 1 });
  const r = await as(admin, 'patch', `/api/sensors/${sid}`, { roomId: null, x_m: null, y_m: null, state: 'unassigned' });
  expect(r.status).toBe(200);
  expect(stateOf(inc)).toBe('resolved');
});

test('disabling an AC (PATCH active 0) and deleting an AC close their incidents', async () => {
  const ac = (await as(admin, 'post', '/api/rooms/1/ac-units', { code: 'Z1', x_m: 2, y_m: 2 })).body.acUnit;
  const ac2 = (await as(admin, 'post', '/api/rooms/1/ac-units', { code: 'Z2', x_m: 4, y_m: 2 })).body.acUnit;
  const i1 = openIncident('ac_zone_hotter', 'ac', ac.id, { roomId: 1, acIds: [ac.id] });
  const i2 = openIncident('ac_zone_hotter', 'ac', ac2.id, { roomId: 1, acIds: [ac2.id] });
  expect((await as(admin, 'patch', `/api/ac-units/${ac.id}`, { active: 0 })).status).toBe(200);
  expect(stateOf(i1)).toBe('resolved');
  expect(stateOf(i2)).toBe('open');
  expect(audits('devices.ac.update')[0].detail).toMatchObject({ id: ac.id, closedIncidents: [i1] });
  expect((await as(admin, 'delete', `/api/ac-units/${ac2.id}`)).status).toBe(204);
  expect(stateOf(i2)).toBe('resolved');
  expect(audits('devices.ac.delete')[0].detail).toMatchObject({ id: ac2.id, closedIncidents: [i2] });
});

test('DELETE sensor without any data: hard delete, 200 mode hard, audit', async () => {
  const sid = (await as(admin, 'post', '/api/sensors', { name: 'พิมพ์ MAC ผิด', mac: 'a4c138000aaa', roomId: 1 })).body.sensor.id;
  const r = await as(admin, 'delete', `/api/sensors/${sid}`);
  expect(r.status).toBe(200);
  expect(r.body).toEqual({ mode: 'hard', closedIncidents: 0 });
  expect(db.prepare('SELECT COUNT(*) AS n FROM sensors WHERE id = ?').get(sid).n).toBe(0);
  expect(audits('devices.sensor.delete')[0].detail).toMatchObject({ id: sid, mac: 'a4c138000aaa', name: 'พิมพ์ MAC ผิด', mode: 'hard' });
  expect((await as(admin, 'delete', `/api/sensors/${sid}`)).status).toBe(404);
});

test('DELETE sensor with data: soft delete — gone from lists, readings kept, incidents closed', async () => {
  const sid = addSensor(db, { mac: 'aa03', name: 'หน้าต่าง' });
  addRaw(db, sid, 1000, 25);
  const inc = openIncident('sensor_offline', 'sensor', sid, { roomId: 1 });
  const r = await as(admin, 'delete', `/api/sensors/${sid}`);
  expect(r.body).toEqual({ mode: 'soft', closedIncidents: 1 });
  expect(stateOf(inc)).toBe('resolved');
  expect(db.prepare('SELECT COUNT(*) AS n FROM readings_raw WHERE sensor_id = ?').get(sid).n).toBe(1);
  for (const url of ['/api/sensors', '/api/sensors?roomId=1', '/api/sensors?state=unassigned']) {
    expect((await as(viewer, 'get', url)).body.sensors.map((s) => s.id)).not.toContain(sid);
  }
  expect((await as(viewer, 'get', '/api/readings/latest')).body.sensors.map((s) => s.sensorId)).not.toContain(sid);
  expect((await as(admin, 'patch', `/api/sensors/${sid}`, { name: 'x' })).status).toBe(404);
  // incident history still shows the name with (ลบแล้ว)
  const inc2 = (await as(viewer, 'get', '/api/incidents?state=resolved')).body.incidents.find((i) => i.id === inc);
  expect(inc2.target.name).toBe('หน้าต่าง (ลบแล้ว)');
  expect(audits('devices.sensor.delete')[0].detail).toMatchObject({ id: sid, mode: 'soft', closedIncidents: [inc] });
});

test('POST /api/sensors with a soft-deleted MAC restores it (201), audited; a live MAC is still 409', async () => {
  const sid = addSensor(db, { mac: 'a4c138000bbb', name: 'เก่า' });
  addRaw(db, sid, 1000, 25);
  await as(admin, 'delete', `/api/sensors/${sid}`);
  const r = await as(admin, 'post', '/api/sensors', { name: 'ใหม่', mac: 'a4:c1:38:00:0b:bb', roomId: 1 });
  expect(r.status).toBe(201);
  expect(r.body.sensor).toMatchObject({ id: sid, name: 'ใหม่', state: 'active', room_id: 1, deleted_at: null });
  expect(audits('devices.sensor.restore')[0].detail).toMatchObject({ id: sid, mac: 'a4c138000bbb', roomId: 1 });
  expect((await as(viewer, 'get', '/api/sensors?roomId=1')).body.sensors.map((s) => s.id)).toContain(sid);
  const dup = await as(admin, 'post', '/api/sensors', { name: 'ซ้ำ', mac: 'a4c138000bbb' });
  expect([dup.status, dup.body.error]).toEqual([409, 'mac_taken']);
});

test('sensor lifecycle writes are admin only (403 staff/viewer, 401 anonymous)', async () => {
  const sid = addSensor(db, { mac: 'aa04' });
  for (const cookie of [staff, viewer]) {
    expect((await as(cookie, 'delete', `/api/sensors/${sid}`)).status).toBe(403);
    expect((await as(cookie, 'patch', `/api/sensors/${sid}`, { state: 'disabled' })).status).toBe(403);
    expect((await as(cookie, 'patch', '/api/gateways/1', { name: 'x' })).status).toBe(403);
    expect((await as(cookie, 'delete', '/api/gateways/1')).status).toBe(403);
  }
  expect((await request(app).delete(`/api/sensors/${sid}`)).status).toBe(401);
  expect((await request(app).delete('/api/gateways/1')).status).toBe(401);
  expect(db.prepare('SELECT state, deleted_at FROM sensors WHERE id = ?').get(sid)).toEqual({ state: 'active', deleted_at: null });
});

test('bad ids and bodies are rejected by zod', async () => {
  expect((await as(admin, 'delete', '/api/sensors/abc')).status).toBe(400);
  expect((await as(admin, 'delete', '/api/gateways/abc')).status).toBe(400);
  expect((await as(admin, 'patch', '/api/gateways/1', { name: '' })).status).toBe(400);
  expect((await as(admin, 'patch', '/api/gateways/1', { name: 'x', extra: 1 })).status).toBe(400);
});

function addGateway(topic = 'gw_x', name = null) {
  const id = Number(db.prepare('INSERT INTO gateways(topic, name, online, last_seen) VALUES (?, ?, 0, 1000)').run(topic, name ?? topic).lastInsertRowid);
  return id;
}

test('gateway: rename; delete (closes incident, revokes MQTT password, unlinks sensors, hides everywhere, no restore); audited', async () => {
  const gw = addGateway('gw_old');
  db.prepare("INSERT INTO gateway_credentials(gateway_id, password_hash, set_at) VALUES (?, 'h', 1)").run(gw);
  const sid = addSensor(db, { mac: 'aa05' });
  db.prepare('UPDATE sensors SET gateway_id = ? WHERE id = ?').run(gw, sid);
  const inc = openIncident('gateway_offline', 'gateway', gw, { topic: 'gw_old' });
  let r = await as(admin, 'patch', `/api/gateways/${gw}`, { name: 'ชั้น 2' });
  expect(r.status).toBe(200);
  expect(r.body.gateway.name).toBe('ชั้น 2');
  expect(audits('devices.gateway.rename')[0].detail).toMatchObject({ id: gw, name: 'ชั้น 2' });

  r = await as(admin, 'delete', `/api/gateways/${gw}`);
  expect(r.status).toBe(200);
  expect(r.body).toEqual({ closedIncidents: 1, unlinkedSensors: 1 });
  expect(stateOf(inc)).toBe('resolved');
  expect(audits('devices.gateway.delete')[0].detail).toMatchObject({ id: gw, topic: 'gw_old', name: 'ชั้น 2', closedIncidents: [inc], unlinkedSensors: 1 });
  expect(db.prepare('SELECT COUNT(*) AS n FROM gateway_credentials WHERE gateway_id = ?').get(gw).n).toBe(0);
  expect(db.prepare('SELECT gateway_id FROM sensors WHERE id = ?').get(sid).gateway_id).toBeNull();

  const st = (await as(staff, 'get', '/api/system/status')).body;
  expect(st.gateways.map((g) => g.id)).not.toContain(gw);
  expect(st.retiredGateways).toBeUndefined();
  expect((await as(viewer, 'get', '/api/gateways')).body.gateways.map((g) => g.id)).not.toContain(gw);

  // no way back: a second delete, rename, new password and the old restore/retire endpoints all fail
  expect((await as(admin, 'delete', `/api/gateways/${gw}`)).status).toBe(404);
  expect((await as(admin, 'patch', `/api/gateways/${gw}`, { name: 'x' })).status).toBe(404);
  expect((await as(admin, 'post', `/api/gateways/${gw}/mqtt-password`, {})).status).toBe(404);
  expect((await as(admin, 'post', `/api/gateways/${gw}/restore`, {})).status).toBe(404);
  expect((await as(admin, 'post', `/api/gateways/${gw}/retire`, {})).status).toBe(404);
  expect((await as(admin, 'delete', '/api/gateways/9999')).status).toBe(404);
  expect((await as(admin, 'patch', '/api/gateways/9999', { name: 'x' })).status).toBe(404);
});

test('reports keep a deleted sensor’s history, named with (ลบแล้ว)', async () => {
  const now = Date.now();
  const ts = Math.floor((now - 3600000) / 60000) * 60000;
  const sid = addSensor(db, { mac: 'aa05', name: 'เซนเซอร์ที่ลบ' });
  db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, avg_humidity, samples) VALUES (?, ?, 25, 24.9, 25.1, 50, 1)').run(ts, sid);
  await as(admin, 'delete', `/api/sensors/${sid}`);
  const csv = await as(viewer, 'get', `/api/reports/readings.csv?roomId=1&from=${now - 86400000}&to=${now}&bucket=1m`);
  expect(csv.status).toBe(200);
  expect(csv.text).toContain('เซนเซอร์ที่ลบ (ลบแล้ว)');
  const pdf = await as(viewer, 'get', `/api/reports/summary.pdf?roomId=1&from=${now - 86400000}&to=${now}`);
  expect(pdf.status).toBe(200);
});

test('moving a sensor to another centre audits the ids of the incidents it closed', async () => {
  const sid = addSensor(db, { mac: 'aa06' });
  const inc = openIncident('temp_out_of_range', 'sensor', sid, { roomId: 1 });
  await as(admin, 'patch', `/api/sensors/${sid}`, { roomId: null, x_m: null, y_m: null, state: 'unassigned' });
  expect(audits('devices.sensor.update')[0].detail.closedIncidents).toEqual([inc]);
});

test('a registered sensor that a gateway has heard is soft-deleted even without data, so it is not rediscovered', async () => {
  const sid = (await as(admin, 'post', '/api/sensors', { name: 'ปิดตั้งแต่แรก', mac: 'a4c138000ccc', roomId: 1 })).body.sensor.id;
  db.prepare("INSERT INTO gateways(topic, name, online, last_seen) VALUES ('gw_h', 'gw_h', 1, 1000)").run();
  db.prepare('UPDATE sensors SET gateway_id = 1, state = ? WHERE id = ?').run('disabled', sid); // heard, but ingest skipped it (disabled) -> no readings
  const r = await as(admin, 'delete', `/api/sensors/${sid}`);
  expect(r.body.mode).toBe('soft');
  expect(db.prepare('SELECT deleted_at FROM sensors WHERE id = ?').get(sid).deleted_at).toEqual(expect.any(Number));
});
