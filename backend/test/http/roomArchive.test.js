import { test, expect, beforeEach } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeApp, seedUsers, loginCookie, addSensor, addMinute } from './helpers.js';

let app, db, admin, staff, viewer, roomId;

beforeEach(async () => {
  let users;
  ({ app, db, users } = makeApp());
  await seedUsers(users);
  admin = await loginCookie(app, 'admin');
  staff = await loginCookie(app, 'staff');
  viewer = await loginCookie(app, 'viewer');
  roomId = (await as(admin, 'post', '/api/rooms', { name: 'ศูนย์ใหม่', width_m: 10, depth_m: 6, height_m: 3 })).body.room.id;
});

const as = (cookie, method, url, body) => {
  const r = request(app)[method](url).set('Cookie', cookie);
  return body === undefined ? r : r.send(body);
};
const audits = (action) => db.prepare('SELECT * FROM audit_log WHERE action = ?').all(action);

test('staff / viewer / anonymous: 403 / 401 on archive, restore, preview and the archived list', async () => {
  for (const cookie of [staff, viewer]) {
    expect((await as(cookie, 'post', `/api/rooms/${roomId}/archive`, {})).status).toBe(403);
    expect((await as(cookie, 'post', `/api/rooms/${roomId}/restore`, {})).status).toBe(403);
    expect((await as(cookie, 'get', `/api/rooms/${roomId}/archive-preview`)).status).toBe(403);
    expect((await as(cookie, 'get', '/api/rooms?archived=1')).status).toBe(403);
  }
  expect((await request(app).post(`/api/rooms/${roomId}/archive`).send({})).status).toBe(401);
  expect(db.prepare('SELECT archived_at FROM rooms WHERE id = ?').get(roomId).archived_at).toBeNull();
});

test('preview returns the counts for the confirm dialog', async () => {
  await as(admin, 'post', `/api/rooms/${roomId}/ac-units`, { code: 'A1', x_m: 2, y_m: 2 });
  await as(admin, 'post', '/api/sensors', { name: 's1', mac: 'aabbccddeeff', roomId });
  const r = await as(admin, 'get', `/api/rooms/${roomId}/archive-preview`);
  expect(r.status).toBe(200);
  expect(r.body).toEqual({ sensors: 1, acUnits: 1, openIncidents: 0 });
  expect((await as(admin, 'get', '/api/rooms/999/archive-preview')).status).toBe(404);
});

test('archive: hides the room from /api/rooms, unassigns sensors, closes incidents, audits', async () => {
  const sid = addSensor(db, { mac: 'bb', roomId, x: 2, y: 2 });
  db.prepare("INSERT INTO incidents(type, target_kind, target_id, state, opened_at, detail) VALUES ('temp_out_of_range','sensor',?, 'open', 1, ?)")
    .run(sid, JSON.stringify({ roomId }));
  const r = await as(admin, 'post', `/api/rooms/${roomId}/archive`, {});
  expect(r.status).toBe(200);
  expect(r.body.room.archived_at).toEqual(expect.any(Number));
  expect((await as(viewer, 'get', '/api/rooms')).body.rooms.map((x) => x.id)).toEqual([1]);
  expect((await as(viewer, 'get', `/api/rooms/${roomId}`)).body.room.archived_at).toEqual(expect.any(Number)); // still readable by URL
  expect(db.prepare('SELECT room_id, state FROM sensors WHERE id = ?').get(sid)).toEqual({ room_id: null, state: 'unassigned' });
  expect(db.prepare('SELECT state FROM incidents').get().state).toBe('resolved');
  expect(db.prepare("SELECT note FROM incident_events WHERE action = 'resolved'").get().note).toBe('ศูนย์ถูกลบ');
  const a = audits('devices.room.archive');
  expect(a).toHaveLength(1);
  expect(JSON.parse(a[0].detail)).toMatchObject({ id: roomId, name: 'ศูนย์ใหม่', closedIncidents: 1, unassignedSensors: 1 });
  expect(db.prepare('SELECT COUNT(*) AS n FROM notification_queue').get().n).toBe(0);
});

test('archive: unknown -> 404 not_found, again -> 409 already_archived; bad id -> 400', async () => {
  expect((await as(admin, 'post', '/api/rooms/999/archive', {})).body).toEqual({ error: 'not_found' });
  expect((await as(admin, 'post', '/api/rooms/999/archive', {})).status).toBe(404);
  await as(admin, 'post', `/api/rooms/${roomId}/archive`, {});
  const again = await as(admin, 'post', `/api/rooms/${roomId}/archive`, {});
  expect(again.status).toBe(409);
  expect(again.body).toEqual({ error: 'already_archived' });
  expect((await as(admin, 'post', '/api/rooms/abc/archive', {})).status).toBe(400);
  expect(audits('devices.room.archive')).toHaveLength(1);
});

test('archived list (admin) and restore with audit; sensors are not re-attached', async () => {
  const sid = addSensor(db, { mac: 'bb', roomId, x: 2, y: 2 });
  await as(admin, 'post', `/api/rooms/${roomId}/archive`, {});
  const list = await as(admin, 'get', '/api/rooms?archived=1');
  expect(list.status).toBe(200);
  expect(list.body.rooms.map((x) => x.id)).toEqual([roomId]);
  const r = await as(admin, 'post', `/api/rooms/${roomId}/restore`, {});
  expect(r.status).toBe(200);
  expect(r.body.room.archived_at).toBeNull();
  expect((await as(viewer, 'get', '/api/rooms')).body.rooms.map((x) => x.id)).toEqual([1, roomId]);
  expect((await as(admin, 'get', '/api/rooms?archived=1')).body.rooms).toEqual([]);
  expect(db.prepare('SELECT room_id FROM sensors WHERE id = ?').get(sid).room_id).toBeNull();
  expect(audits('devices.room.restore')).toHaveLength(1);
  expect((await as(admin, 'post', `/api/rooms/${roomId}/restore`, {})).status).toBe(409);
  expect((await as(admin, 'post', `/api/rooms/${roomId}/restore`, {})).body).toEqual({ error: 'not_archived' });
  expect((await as(admin, 'post', '/api/rooms/999/restore', {})).status).toBe(404);
});

test('an archived centre rejects new sensors and edits (409 room_archived)', async () => {
  const sid = addSensor(db, { mac: 'cc', roomId: null, state: 'unassigned', x: null, y: null });
  await as(admin, 'post', `/api/rooms/${roomId}/archive`, {});
  let r = await as(admin, 'patch', `/api/sensors/${sid}`, { roomId });
  expect([r.status, r.body.error]).toEqual([409, 'room_archived']);
  r = await as(admin, 'post', '/api/sensors', { name: 'n', mac: '112233445566', roomId });
  expect([r.status, r.body.error]).toEqual([409, 'room_archived']);
  r = await as(admin, 'patch', `/api/rooms/${roomId}`, { name: 'เปลี่ยน' });
  expect([r.status, r.body.error]).toEqual([409, 'room_archived']);
  r = await as(admin, 'post', `/api/rooms/${roomId}/ac-units`, { code: 'Z', x_m: 1, y_m: 1 });
  expect([r.status, r.body.error]).toEqual([409, 'room_archived']);
});

test('incidents of the archived centre are still listed by roomId with the archived flag', async () => {
  const sid = addSensor(db, { mac: 'bb', roomId, x: 2, y: 2 });
  db.prepare("INSERT INTO incidents(type, target_kind, target_id, state, opened_at, detail) VALUES ('temp_out_of_range','sensor',?, 'open', 1, ?)")
    .run(sid, JSON.stringify({ roomId }));
  await as(admin, 'post', `/api/rooms/${roomId}/archive`, {});
  const r = await as(viewer, 'get', `/api/incidents?roomId=${roomId}`);
  expect(r.body.incidents).toHaveLength(1);
  expect(r.body.incidents[0].target).toMatchObject({ roomId, roomName: 'ศูนย์ใหม่', roomArchived: true });
});

test('history of an archived centre still opens: PDF report, summary and heatmap answer 200', async () => {
  await as(admin, 'post', `/api/rooms/${roomId}/archive`, {});
  const now = Date.now();
  const pdf = await as(viewer, 'get', `/api/reports/summary.pdf?roomId=${roomId}&from=${now - 86400000}&to=${now}`);
  expect(pdf.status).toBe(200);
  expect(pdf.headers['content-type']).toMatch(/pdf/);
  expect((await as(viewer, 'get', `/api/rooms/${roomId}/heatmap`)).status).toBe(200);
  expect((await as(viewer, 'get', `/api/dashboard/summary?roomId=${roomId}`)).status).toBe(200);
});

test('ACs of an archived centre cannot be edited or deleted (409 room_archived); unknown AC still 404', async () => {
  const ac = (await as(admin, 'post', `/api/rooms/${roomId}/ac-units`, { code: 'A1', x_m: 2, y_m: 2 })).body.acUnit;
  await as(admin, 'post', `/api/rooms/${roomId}/archive`, {});
  let r = await as(admin, 'patch', `/api/ac-units/${ac.id}`, { name: 'เปลี่ยน' });
  expect([r.status, r.body.error]).toEqual([409, 'room_archived']);
  r = await as(admin, 'delete', `/api/ac-units/${ac.id}`);
  expect([r.status, r.body.error]).toEqual([409, 'room_archived']);
  expect(db.prepare('SELECT name, active FROM ac_units WHERE id = ?').get(ac.id)).toMatchObject({ active: 1 });
  expect((await as(admin, 'patch', '/api/ac-units/9999', { name: 'x' })).status).toBe(404);
  expect((await as(admin, 'delete', '/api/ac-units/9999')).status).toBe(404);
  // after restore it is editable again
  await as(admin, 'post', `/api/rooms/${roomId}/restore`, {});
  expect((await as(admin, 'patch', `/api/ac-units/${ac.id}`, { name: 'เปลี่ยน' })).status).toBe(200);
  expect((await as(admin, 'delete', `/api/ac-units/${ac.id}`)).status).toBe(204);
});

test('plan files of an archived centre cannot be uploaded or deleted (409 room_archived)', async () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'itsc-ra-'));
  try {
    const m = makeApp({ dataDir });
    await seedUsers(m.users);
    const adm = await loginCookie(m.app, 'admin');
    const rid = (await request(m.app).post('/api/rooms').set('Cookie', adm).send({ name: 'ผัง', width_m: 10, depth_m: 6, height_m: 3 })).body.room.id;
    expect((await request(m.app).post(`/api/rooms/${rid}/plan2d`).set('Cookie', adm).attach('file', PNG, 'p.png')).status).toBe(200);
    await request(m.app).post(`/api/rooms/${rid}/archive`).set('Cookie', adm).send({});
    let r = await request(m.app).post(`/api/rooms/${rid}/plan2d`).set('Cookie', adm).attach('file', PNG, 'p.png');
    expect([r.status, r.body.error]).toEqual([409, 'room_archived']);
    r = await request(m.app).delete(`/api/rooms/${rid}/plan2d`).set('Cookie', adm);
    expect([r.status, r.body.error]).toEqual([409, 'room_archived']);
    expect((await request(m.app).get(`/api/rooms/${rid}/plan2d`).set('Cookie', adm)).status).toBe(200); // still readable
    expect(m.db.prepare('SELECT plan2d_path FROM rooms WHERE id = ?').get(rid).plan2d_path).not.toBeNull();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('summary.pdf of an archived centre still reports its former sensors and incidents (not empty)', async () => {
  const now = Date.now();
  const sid = addSensor(db, { mac: 'dd', name: 'เซนเซอร์เก่า', roomId, x: 2, y: 2 });
  const other = addSensor(db, { mac: 'ee', name: 'ของห้องอื่น', roomId: 1, x: 2, y: 2 });
  addMinute(db, sid, Math.floor((now - 3600000) / 60000) * 60000, 25);
  addMinute(db, other, Math.floor((now - 3600000) / 60000) * 60000, 25);
  db.prepare("INSERT INTO incidents(type, target_kind, target_id, state, opened_at, detail) VALUES ('temp_out_of_range','sensor',?, 'open', ?, ?)")
    .run(sid, now - 7200000, JSON.stringify({ roomId }));
  db.prepare("INSERT INTO incidents(type, target_kind, target_id, state, opened_at, detail) VALUES ('temp_out_of_range','sensor',?, 'open', ?, ?)")
    .run(other, now - 7200000, JSON.stringify({ roomId: 1 }));
  await as(admin, 'post', `/api/rooms/${roomId}/archive`, {});
  expect(db.prepare('SELECT room_id FROM sensors WHERE id = ?').get(sid).room_id).toBeNull();
  const pdf = await as(viewer, 'get', `/api/reports/summary.pdf?roomId=${roomId}&from=${now - 86400000}&to=${now + 60000}`);
  expect(pdf.status).toBe(200);
  const a = audits('reports.export');
  expect(JSON.parse(a.at(-1).detail)).toMatchObject({ kind: 'summary.pdf', roomId, sensors: 1, incidents: 1 });
  // restore + archive again (sensors were not re-attached): the first archive's members are kept, not wiped
  await as(admin, 'post', `/api/rooms/${roomId}/restore`, {});
  await as(admin, 'post', `/api/rooms/${roomId}/archive`, {});
  expect(db.prepare('SELECT sensor_id FROM room_archive_sensors WHERE room_id = ?').all(roomId)).toEqual([{ sensor_id: sid }]);
  await as(viewer, 'get', `/api/reports/summary.pdf?roomId=${roomId}&from=${now - 86400000}&to=${now + 60000}`);
  expect(JSON.parse(audits('reports.export').at(-1).detail)).toMatchObject({ sensors: 1, incidents: 1 });
});

test('archive -> restore -> new sensor -> archive: the report keeps both sensors, each only up to the archive it left in', async () => {
  const now = Date.now();
  const a = addSensor(db, { mac: 'a1', name: 'ก่อน', roomId, x: 2, y: 2 });
  await as(admin, 'post', `/api/rooms/${roomId}/archive`, {});
  const t1 = db.prepare('SELECT archived_at FROM rooms WHERE id = ?').get(roomId).archived_at;
  await as(admin, 'post', `/api/rooms/${roomId}/restore`, {});
  const b = addSensor(db, { mac: 'b1', name: 'หลัง', roomId, x: 3, y: 3 });
  db.prepare('UPDATE sensors SET room_id = 1 WHERE id = ?').run(a); // the first sensor now serves another centre
  await as(admin, 'post', `/api/rooms/${roomId}/archive`, {});
  // pretend the second archive happened later than the first
  db.prepare('UPDATE rooms SET archived_at = ? WHERE id = ?').run(t1 + 7200000, roomId);
  db.prepare('UPDATE room_archive_sensors SET until_ts = ? WHERE room_id = ? AND sensor_id = ?').run(t1 + 7200000, roomId, b);
  const m = (ms) => Math.floor(ms / 60000) * 60000;
  addMinute(db, a, m(t1 - 600000), 20); // while it was in this centre
  addMinute(db, a, m(t1 + 3600000), 40); // after it moved to centre 1: must not count here
  addMinute(db, b, m(t1 + 3600000), 30);
  const r = await as(viewer, 'get', `/api/reports/readings.csv?roomId=${roomId}&from=${t1 - 3600000}&to=${t1 + 7200000}&bucket=1m`);
  const lines = r.text.split(/\r?\n/);
  expect(lines.filter((l) => l.includes('ก่อน'))).toHaveLength(1); // its reading after it moved is not exported
  expect(lines.filter((l) => l.includes('หลัง'))).toHaveLength(1);
  await as(viewer, 'get', `/api/reports/summary.pdf?roomId=${roomId}&from=${t1 - 3600000}&to=${t1 + 7200000}`);
  expect(JSON.parse(audits('reports.export').at(-1).detail)).toMatchObject({ sensors: 2 });
  expect(db.prepare('SELECT sensor_id, until_ts FROM room_archive_sensors WHERE room_id = ? ORDER BY sensor_id').all(roomId))
    .toEqual([{ sensor_id: a, until_ts: t1 }, { sensor_id: b, until_ts: t1 + 7200000 }]);
});

test('readings.csv of an archived centre exports the sensors it had', async () => {
  const now = Date.now();
  const sid = addSensor(db, { mac: 'dd', name: 'เซนเซอร์เก่า', roomId, x: 2, y: 2 });
  addMinute(db, sid, Math.floor((now - 3600000) / 60000) * 60000, 25);
  await as(admin, 'post', `/api/rooms/${roomId}/archive`, {});
  const r = await as(viewer, 'get', `/api/reports/readings.csv?roomId=${roomId}&from=${now - 7200000}&to=${now + 60000}&bucket=1m`);
  expect(r.status).toBe(200);
  expect(r.text).toContain('เซนเซอร์เก่า');
});
