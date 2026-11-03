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

test('rooms: create validates HH:MM and open_days, patch updates, audit written', async () => {
  const good = { name: 'ห้อง HQ', width_m: 10, depth_m: 8, height_m: 3, open_time: '08:30', close_time: '17:00', open_days: '1,2,3,4,5' };
  const r = await as(admin, 'post', '/api/rooms', good);
  expect(r.status).toBe(201);
  expect(r.body.room).toMatchObject({ name: 'ห้อง HQ', open_time: '08:30' });
  for (const bad of [{ open_time: '8:30' }, { close_time: '25:00' }, { open_days: '8' }, { open_days: '1,,2' }, { width_m: 0 }]) {
    expect((await as(admin, 'post', '/api/rooms', { ...good, ...bad })).status).toBe(400);
  }
  const p = await as(admin, 'patch', `/api/rooms/${r.body.room.id}`, { close_time: '18:00' });
  expect(p.body.room.close_time).toBe('18:00');
  expect((await as(admin, 'patch', '/api/rooms/999', { name: 'x' })).status).toBe(404);
  expect((await as(admin, 'patch', '/api/rooms/1', { open_days: 'mon' })).status).toBe(400);
  expect(audits('devices.room.create')).toHaveLength(1);
  expect(audits('devices.room.update')).toHaveLength(1);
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
