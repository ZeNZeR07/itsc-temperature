import { test, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { makeApp, seedUsers, loginCookie } from './helpers.js';

// "registered" separates sensors an admin has added/named (show in the main list even without a centre)
// from MACs the gateway merely heard (show in "พบเซนเซอร์ใหม่").
let app, db, cookie;

beforeEach(async () => {
  let users;
  ({ app, db, users } = makeApp());
  await seedUsers(users);
  cookie = await loginCookie(app, 'admin');
});

const list = async () => (await request(app).get('/api/sensors').set('Cookie', cookie)).body.sensors;

test('a sensor added by an admin without a centre is registered', async () => {
  const r = await request(app).post('/api/sensors').set('Cookie', cookie).send({ name: 'ยังไม่ติด', mac: 'a4c138000101' });
  expect(r.status).toBe(201);
  expect(r.body.sensor).toMatchObject({ state: 'unassigned', room_id: null, registered: 1 });
});

test('a MAC only heard by the gateway is not registered until an admin names or assigns it', async () => {
  const id = Number(db.prepare("INSERT INTO sensors(mac, name, state) VALUES ('a4c138000102', 'MI_A4C138000102', 'unassigned')").run().lastInsertRowid);
  expect((await list()).find((s) => s.id === id).registered).toBe(0);
  const r = await request(app).patch(`/api/sensors/${id}`).set('Cookie', cookie).send({ name: 'ประตู' });
  expect(r.status).toBe(200);
  expect(r.body.sensor.registered).toBe(1);
});
