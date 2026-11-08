import { test, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { makeApp, seedUsers, loginCookie, addSensor } from './helpers.js';

let app, db, admin, staff, viewer, sid;

beforeEach(async () => {
  let users;
  ({ app, db, users } = makeApp());
  await seedUsers(users);
  admin = await loginCookie(app, 'admin');
  staff = await loginCookie(app, 'staff');
  viewer = await loginCookie(app, 'viewer');
  sid = addSensor(db, { mac: 'aa', roomId: null, state: 'unassigned', x: null, y: null });
});

const as = (cookie, method, url, body) => {
  const r = request(app)[method](url).set('Cookie', cookie);
  return body === undefined ? r : r.send(body);
};
const audits = (action) => db.prepare('SELECT * FROM audit_log WHERE action = ?').all(action);

test('read routes: every role can list, anonymous cannot', async () => {
  for (const url of ['/api/sensors', '/api/gateways', '/api/rooms', '/api/rooms/1', '/api/rooms/1/ac-units']) {
    expect((await request(app).get(url)).status).toBe(401);
    expect((await as(viewer, 'get', url)).status).toBe(200);
  }
  expect((await as(viewer, 'get', '/api/rooms/1/ac-units')).body.acUnits).toHaveLength(4);
  expect((await as(viewer, 'get', '/api/rooms/999')).status).toBe(404);
  expect((await as(viewer, 'get', '/api/sensors')).body.sensors[0].mac).toBe('aa');
});

test('staff and viewer cannot mutate (403)', async () => {
  for (const cookie of [staff, viewer]) {
    expect((await as(cookie, 'patch', `/api/sensors/${sid}`, { name: 'x' })).status).toBe(403);
    expect((await as(cookie, 'post', '/api/rooms', {})).status).toBe(403);
    expect((await as(cookie, 'patch', '/api/rooms/1', { name: 'x' })).status).toBe(403);
    expect((await as(cookie, 'post', '/api/rooms/1/ac-units', {})).status).toBe(403);
    expect((await as(cookie, 'patch', '/api/ac-units/1', { x_m: 1 })).status).toBe(403);
    expect((await as(cookie, 'delete', '/api/ac-units/1')).status).toBe(403);
  }
});

test('admin PATCH sensor stores Thai name and binds to room, with audit', async () => {
  const r = await as(admin, 'patch', `/api/sensors/${sid}`, { name: 'โต๊ะกลาง', roomId: 1, x_m: 12, y_m: 3, state: 'active' });
  expect(r.status).toBe(200);
  expect(r.body.sensor).toMatchObject({ name: 'โต๊ะกลาง', room_id: 1, x_m: 12, y_m: 3, state: 'active' });
  expect(db.prepare('SELECT name FROM sensors WHERE id = ?').get(sid).name).toBe('โต๊ะกลาง');
  expect(audits('devices.sensor.update')).toHaveLength(1);
});

test('sensor PATCH errors: out_of_room, sensor_needs_room, bad name, unknown room, 404', async () => {
  let r = await as(admin, 'patch', `/api/sensors/${sid}`, { roomId: 1, x_m: 99, y_m: 3 });
  expect(r.status).toBe(400);
  expect(r.body.error).toBe('out_of_room');
  r = await as(admin, 'patch', `/api/sensors/${sid}`, { state: 'active' });
  expect(r.body.error).toBe('sensor_needs_room');
  expect((await as(admin, 'patch', `/api/sensors/${sid}`, { name: '' })).status).toBe(400);
  expect((await as(admin, 'patch', `/api/sensors/${sid}`, { name: 'x'.repeat(65) })).status).toBe(400);
  expect((await as(admin, 'patch', `/api/sensors/${sid}`, { roomId: 77 })).body.error).toBe('room_not_found');
  expect((await as(admin, 'patch', '/api/sensors/9999', { name: 'x' })).status).toBe(404);
  expect(audits('devices.sensor.update')).toHaveLength(0);
});

test('rooms: create with optional per-weekday hours, legacy single-time fields rejected, patch updates, audit written', async () => {
  const good = { name: 'ห้อง HQ', width_m: 10, depth_m: 8, height_m: 3, hours: [{ weekday: 6, open_time: '09:00', close_time: '13:00' }] };
  const r = await as(admin, 'post', '/api/rooms', good);
  expect(r.status).toBe(201);
  expect(r.body.room).toMatchObject({ name: 'ห้อง HQ', hours: [{ weekday: 6, open_time: '09:00', close_time: '13:00' }] });
  const noHours = await as(admin, 'post', '/api/rooms', { name: 'x', width_m: 1, depth_m: 1, height_m: 1 });
  expect(noHours.status).toBe(201);
  expect(noHours.body.room.hours).toEqual([]);
  for (const bad of [{ open_time: '08:30' }, { close_time: '17:00' }, { open_days: '1,2' }, { width_m: 0 },
    { hours: [{ weekday: 1, open_time: '18:00', close_time: '08:00' }] }]) {
    const b = await as(admin, 'post', '/api/rooms', { ...good, ...bad });
    expect(b.status).toBe(400);
    expect(b.body.error).toBe('validation_error');
  }
  const p = await as(admin, 'patch', `/api/rooms/${r.body.room.id}`, { name: 'HQ 2' });
  expect(p.body.room).toMatchObject({ name: 'HQ 2', hours: good.hours });
  expect((await as(admin, 'patch', '/api/rooms/999', { name: 'x' })).status).toBe(404);
  expect((await as(admin, 'patch', '/api/rooms/1', { open_days: '1' })).status).toBe(400);
  expect((await as(admin, 'patch', '/api/rooms/1', { close_time: '18:00' })).status).toBe(400);
  expect(audits('devices.room.create')).toHaveLength(2);
  expect(audits('devices.room.update')).toHaveLength(1);
});

test('GET rooms include hours sorted by weekday', async () => {
  const mf = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_time: '08:00', close_time: '20:00' }));
  expect((await as(viewer, 'get', '/api/rooms')).body.rooms[0].hours).toEqual(mf);
  const one = (await as(viewer, 'get', '/api/rooms/1')).body.room;
  expect(one.hours).toEqual(mf);
  expect(one).not.toHaveProperty('open_time');
});

test('PUT /api/rooms/:id/hours replaces the week in one go, validates, admin-only, audited', async () => {
  const week = [
    { weekday: 6, open_time: '09:00', close_time: '13:00' },
    { weekday: 1, open_time: '07:30', close_time: '18:00' },
  ];
  for (const cookie of [staff, viewer]) expect((await as(cookie, 'put', '/api/rooms/1/hours', { hours: week })).status).toBe(403);
  const r = await as(admin, 'put', '/api/rooms/1/hours', { hours: week });
  expect(r.status).toBe(200);
  expect(r.body.room.hours).toEqual([week[1], week[0]]);
  expect(audits('devices.room.hours')).toHaveLength(1);
  expect(JSON.parse(audits('devices.room.hours')[0].detail)).toMatchObject({ id: 1, weekdays: [1, 6] });

  const bads = [
    { hours: [{ weekday: 1, open_time: '20:00', close_time: '08:00' }] },
    { hours: [{ weekday: 1, open_time: '08:00', close_time: '08:00' }] },
    { hours: [{ weekday: 1, open_time: '8:00', close_time: '20:00' }] },
    { hours: [{ weekday: 0, open_time: '08:00', close_time: '20:00' }] },
    { hours: [{ weekday: 8, open_time: '08:00', close_time: '20:00' }] },
    { hours: [{ weekday: 2, open_time: '08:00', close_time: '20:00' }, { weekday: 2, open_time: '09:00', close_time: '10:00' }] },
    { hours: [{ weekday: 1, open_time: '08:00', close_time: '20:00', extra: 1 }] },
    {},
  ];
  for (const bad of bads) {
    const b = await as(admin, 'put', '/api/rooms/1/hours', bad);
    expect(b.status).toBe(400);
    expect(b.body.error).toBe('validation_error');
  }
  expect((await as(viewer, 'get', '/api/rooms/1')).body.room.hours).toEqual([week[1], week[0]]);
  expect((await as(admin, 'put', '/api/rooms/1/hours', { hours: [] })).body.room.hours).toEqual([]);
  expect((await as(admin, 'put', '/api/rooms/999/hours', { hours: [] })).status).toBe(404);
  expect(audits('devices.room.hours')).toHaveLength(2);
});

test('AC units: create, out_of_room, patch, soft delete', async () => {
  let r = await as(admin, 'post', '/api/rooms/1/ac-units', { code: 'AC-5', name: 'แอร์ 5', x_m: 5, y_m: 2 });
  expect(r.status).toBe(201);
  const id = r.body.acUnit.id;
  expect((await as(admin, 'get', '/api/rooms/1/ac-units')).body.acUnits).toHaveLength(5);
  r = await as(admin, 'post', '/api/rooms/1/ac-units', { code: 'AC-6', x_m: 30, y_m: 2 });
  expect(r.status).toBe(400);
  expect(r.body.error).toBe('out_of_room');
  expect((await as(admin, 'post', '/api/rooms/999/ac-units', { code: 'A', x_m: 1, y_m: 1 })).status).toBe(404);
  r = await as(admin, 'patch', `/api/ac-units/${id}`, { x_m: 6.5 });
  expect(r.body.acUnit.x_m).toBe(6.5);
  expect((await as(admin, 'patch', `/api/ac-units/${id}`, { y_m: 50 })).body.error).toBe('out_of_room');
  expect((await as(admin, 'delete', `/api/ac-units/${id}`)).status).toBe(204);
  expect((await as(admin, 'get', '/api/rooms/1/ac-units')).body.acUnits).toHaveLength(4);
  expect(db.prepare('SELECT active FROM ac_units WHERE id = ?').get(id).active).toBe(0);
  expect((await as(admin, 'delete', '/api/ac-units/9999')).status).toBe(404);
  expect(audits('devices.ac.create')).toHaveLength(1);
  expect(audits('devices.ac.update')).toHaveLength(1);
  expect(audits('devices.ac.delete')).toHaveLength(1);
});

test('GET /api/sensors filters by roomId and state', async () => {
  const bound = addSensor(db, { mac: 'bb', roomId: 1, state: 'active', x: 1, y: 1 });
  expect((await as(viewer, 'get', '/api/sensors?roomId=1')).body.sensors.map((s) => s.id)).toEqual([bound]);
  expect((await as(viewer, 'get', '/api/sensors?state=unassigned')).body.sensors.map((s) => s.id)).toEqual([sid]);
  expect((await as(viewer, 'get', '/api/sensors?roomId=1&state=unassigned')).body.sensors).toEqual([]);
  expect((await as(viewer, 'get', '/api/sensors')).body.sensors).toHaveLength(2);
  expect((await as(viewer, 'get', '/api/sensors?state=nope')).status).toBe(400);
});

test('"ย้ายออกจากศูนย์": PATCH roomId null + state unassigned clears the room and position', async () => {
  const bound = addSensor(db, { mac: 'cc', roomId: 1, state: 'active', x: 2, y: 2 });
  const r = await as(admin, 'patch', `/api/sensors/${bound}`, { roomId: null, x_m: null, y_m: null, state: 'unassigned' });
  expect(r.status).toBe(200);
  expect(r.body.sensor).toMatchObject({ room_id: null, x_m: null, y_m: null, state: 'unassigned' });
});

test('POST /api/sensors: admin pre-registers by MAC (any format), 201 + audit; active with a centre, unassigned without', async () => {
  let r = await as(admin, 'post', '/api/sensors', { name: 'โต๊ะกลาง', mac: 'A4:C1:38:41:67:E1', roomId: 1 });
  expect(r.status).toBe(201);
  expect(r.body.sensor).toMatchObject({ name: 'โต๊ะกลาง', mac: 'a4c1384167e1', room_id: 1, state: 'active' });
  r = await as(admin, 'post', '/api/sensors', { name: 'ยังไม่ระบุที่', mac: 'a4-c1-38-ea-79-53' });
  expect(r.status).toBe(201);
  expect(r.body.sensor).toMatchObject({ mac: 'a4c138ea7953', room_id: null, state: 'unassigned' });
  r = await as(admin, 'post', '/api/sensors', { name: 'null centre', mac: 'a4c138000003', roomId: null });
  expect(r.body.sensor.state).toBe('unassigned');
  const logs = audits('devices.sensor.create');
  expect(logs).toHaveLength(3);
  expect(JSON.parse(logs[0].detail)).toMatchObject({ id: expect.any(Number), mac: 'a4c1384167e1', roomId: 1 });
});

test('POST /api/sensors: duplicate MAC is 409 mac_taken (whatever the format), with the existing sensor id', async () => {
  const r = await as(admin, 'post', '/api/sensors', { name: 'ตัวแรก', mac: '0000000000aa' });
  expect(r.status).toBe(201);
  const dup = await as(admin, 'post', '/api/sensors', { name: 'ซ้ำอีก', mac: '00-00-00-00-00-AA', roomId: 1 });
  expect(dup.status).toBe(409);
  expect(dup.body).toEqual({ error: 'mac_taken', sensorId: r.body.sensor.id, state: 'unassigned' });
  expect(audits('devices.sensor.create')).toHaveLength(1);
});

test('POST /api/sensors: validation (name, MAC shape, unknown centre) and RBAC', async () => {
  for (const bad of [{ mac: 'a4c1384167e1' }, { name: '', mac: 'a4c1384167e1' }, { name: 'x'.repeat(65), mac: 'a4c1384167e1' },
    { name: 'x' }, { name: 'x', mac: 'a4c1384167' }, { name: 'x', mac: 'zz:c1:38:41:67:e1' }, { name: 'x', mac: 'a4c1384167e1', extra: 1 }]) {
    const r = await as(admin, 'post', '/api/sensors', bad);
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('validation_error');
  }
  const unknownRoom = await as(admin, 'post', '/api/sensors', { name: 'x', mac: 'a4c1384167e1', roomId: 77 });
  expect(unknownRoom.status).toBe(400);
  expect(unknownRoom.body.error).toBe('room_not_found');
  expect((await request(app).post('/api/sensors').send({ name: 'x', mac: 'a4c1384167e1' })).status).toBe(401);
  for (const cookie of [staff, viewer]) {
    expect((await as(cookie, 'post', '/api/sensors', { name: 'x', mac: 'a4c1384167e1' })).status).toBe(403);
  }
  expect(audits('devices.sensor.create')).toHaveLength(0);
  expect(db.prepare("SELECT COUNT(*) AS n FROM sensors WHERE mac = 'a4c1384167e1'").get().n).toBe(0);
});

test('AC kind via the API: default cassette, wall validation, snapping, enum, audit', async () => {
  let r = await as(admin, 'post', '/api/rooms/1/ac-units', { code: 'K1', x_m: 5, y_m: 2 });
  expect(r.body.acUnit).toMatchObject({ kind: 'cassette', facing_deg: null, mount_height_m: null });
  const cassetteId = r.body.acUnit.id;
  expect((await as(admin, 'get', '/api/rooms/1/ac-units')).body.acUnits.every((a) => a.kind === 'cassette')).toBe(true);

  r = await as(admin, 'post', '/api/rooms/1/ac-units', { code: 'K2', x_m: 5, y_m: 3, kind: 'wall' });
  expect(r.status).toBe(400);
  expect(r.body.error).toBe('ac_wall_required');
  r = await as(admin, 'post', '/api/rooms/1/ac-units', { code: 'K2', x_m: 5, y_m: 3, kind: 'ceiling' });
  expect(r.status).toBe(400);
  r = await as(admin, 'post', '/api/rooms/1/ac-units', { code: 'K2', x_m: 0, y_m: 3, kind: 'wall', facing_deg: 400 });
  expect(r.status).toBe(400);
  r = await as(admin, 'post', '/api/rooms/1/ac-units', { code: 'K2', x_m: 0, y_m: 3, kind: 'wall', mount_height_m: 9 });
  expect(r.status).toBe(400);
  r = await as(admin, 'post', '/api/rooms/1/ac-units', { code: 'K2', x_m: 0, y_m: 3, kind: 'wall', mount_height_m: 3.5 });
  expect(r.body.error).toBe('invalid_mount_height');

  r = await as(admin, 'post', '/api/rooms/1/ac-units', { code: 'K2', x_m: 0, y_m: 3, kind: 'wall', facing_deg: 180 });
  expect(r.status).toBe(400);
  expect(r.body.error).toBe('invalid_facing');

  r = await as(admin, 'post', '/api/rooms/1/ac-units', { code: 'K3', x_m: 0.02, y_m: 3, kind: 'wall' });
  expect(r.status).toBe(201);
  expect(r.body.acUnit).toMatchObject({ kind: 'wall', x_m: 0, y_m: 3, facing_deg: 0, mount_height_m: 2.2 });
  expect(JSON.parse(audits('devices.ac.create').at(-1).detail)).toMatchObject({ code: 'K3', kind: 'wall' });

  r = await as(admin, 'patch', `/api/ac-units/${cassetteId}`, { kind: 'wall', x_m: 5, y_m: 0, mount_height_m: 2.4 });
  expect(r.body.acUnit).toMatchObject({ kind: 'wall', y_m: 0, facing_deg: 90, mount_height_m: 2.4 });
  expect(JSON.parse(audits('devices.ac.update').at(-1).detail).fields).toEqual(expect.arrayContaining(['kind', 'mount_height_m']));
  r = await as(admin, 'patch', `/api/ac-units/${cassetteId}`, { kind: 'cassette', x_m: 5, y_m: 2 });
  expect(r.body.acUnit).toMatchObject({ kind: 'cassette', facing_deg: null, mount_height_m: null });
  expect((await as(staff, 'patch', `/api/ac-units/${cassetteId}`, { kind: 'wall' })).status).toBe(403);
});

test('resizing a room that refits a wall AC audits the AC change (devices.ac.update, reason room_resize)', async () => {
  const room = (await as(admin, 'get', '/api/rooms/1')).body.room;
  let r = await as(admin, 'post', '/api/rooms/1/ac-units', { code: 'KW', x_m: room.width_m, y_m: 1, kind: 'wall' });
  expect(r.status).toBe(201);
  const id = r.body.acUnit.id;
  const before = audits('devices.ac.update').length;
  r = await as(admin, 'patch', '/api/rooms/1', { name: 'renamed only' });
  expect(audits('devices.ac.update')).toHaveLength(before);
  r = await as(admin, 'patch', '/api/rooms/1', { width_m: room.width_m - 1 });
  expect(r.status).toBe(200);
  const moved = (await as(admin, 'get', '/api/rooms/1/ac-units')).body.acUnits.find((a) => a.id === id);
  expect(moved).toMatchObject({ kind: 'wall', x_m: room.width_m - 1, facing_deg: 180 });
  const logs = audits('devices.ac.update');
  expect(logs).toHaveLength(before + 1);
  expect(JSON.parse(logs.at(-1).detail)).toMatchObject({ id, reason: 'room_resize', roomId: 1 });
});
