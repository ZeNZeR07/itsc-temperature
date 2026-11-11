import { test, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeApp, seedUsers, loginCookie } from './helpers.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 2)]);
const GLB = Buffer.concat([Buffer.from('glTF'), Buffer.alloc(64, 3)]);

let app, db, admin, staff, viewer, dataDir;

beforeEach(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'itsc-fp-'));
  let users;
  ({ app, db, users } = makeApp({ dataDir }));
  await seedUsers(users);
  admin = await loginCookie(app, 'admin');
  staff = await loginCookie(app, 'staff');
  viewer = await loginCookie(app, 'viewer');
});
afterEach(() => fs.rmSync(dataDir, { recursive: true, force: true }));

const upload = (kind, buf, filename, cookie = admin) =>
  request(app).post(`/api/rooms/1/${kind}`).set('Cookie', cookie).attach('file', buf, filename);
const filesInUploads = () => {
  const dir = path.join(dataDir, 'uploads');
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
};

test('migration 003 adds scene columns and seeds room 1 as co_working', () => {
  const room = db.prepare('SELECT * FROM rooms WHERE id = 1').get();
  expect(room.builtin_scene).toBe('co_working');
  expect(room.model3d_scale).toBe(1);
  expect(room.model3d_rotation_y).toBe(0);
  expect(room.model3d_offset_x).toBe(0);
  expect(room.model3d_offset_z).toBe(0);
  expect(room.model3d_offset_y).toBe(0);
});

test('plan image is served when the data dir sits under a dot-folder (e.g. preview .pv/data)', async () => {
  const dotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'itsc-fp-'));
  const nested = path.join(dotDir, '.pv', 'data');
  fs.mkdirSync(nested, { recursive: true });
  let users;
  const ctx = makeApp({ dataDir: nested });
  users = ctx.users;
  await seedUsers(users);
  const cookie = await loginCookie(ctx.app, 'admin');
  expect((await request(ctx.app).post('/api/rooms/1/plan2d').set('Cookie', cookie).attach('file', PNG, 'plan.png')).status).toBe(200);
  const g = await request(ctx.app).get('/api/rooms/1/plan2d').set('Cookie', cookie).buffer(true).parse(binary);
  expect(g.status).toBe(200);
  expect(Buffer.compare(g.body, PNG)).toBe(0);
  fs.rmSync(dotDir, { recursive: true, force: true });
});

test('text file named .png is rejected with 400 invalid_file_type', async () => {
  const r = await upload('plan2d', Buffer.from('hello, not an image'), 'plan.png');
  expect(r.status).toBe(400);
  expect(r.body.error).toBe('invalid_file_type');
  expect(filesInUploads()).toHaveLength(0);
});

test('real PNG uploads, is served back byte-identical with safe headers, and is audited', async () => {
  const r = await upload('plan2d', PNG, 'plan.png');
  expect(r.status).toBe(200);
  expect(r.body.room.plan2d_path).toMatch(/\.png$/);
  const g = await request(app).get('/api/rooms/1/plan2d').set('Cookie', viewer).buffer(true).parse(binary);
  expect(g.status).toBe(200);
  expect(g.headers['content-type']).toBe('image/png');
  expect(g.headers['x-content-type-options']).toBe('nosniff');
  expect(Buffer.compare(g.body, PNG)).toBe(0);
  const a = db.prepare("SELECT detail FROM audit_log WHERE action = 'floorplan.plan2d.upload'").all();
  expect(a).toHaveLength(1);
});

test('uploaded JPG is served as image/jpeg', async () => {
  await upload('plan2d', JPG, 'plan.jpg');
  const g = await request(app).get('/api/rooms/1/plan2d').set('Cookie', staff);
  expect(g.headers['content-type']).toBe('image/jpeg');
});

test('replacing the plan deletes the old file', async () => {
  await upload('plan2d', PNG, 'a.png');
  const first = filesInUploads();
  await upload('plan2d', JPG, 'b.jpg');
  const second = filesInUploads();
  expect(first).toHaveLength(1);
  expect(second).toHaveLength(1);
  expect(second[0]).not.toBe(first[0]);
});

test('staff and viewer cannot upload (403); anonymous gets 401', async () => {
  expect((await upload('plan2d', PNG, 'p.png', staff)).status).toBe(403);
  expect((await upload('model3d', GLB, 'm.glb', viewer)).status).toBe(403);
  expect((await request(app).post('/api/rooms/1/plan2d').attach('file', PNG, 'p.png')).status).toBe(401);
  expect((await request(app).get('/api/rooms/1/plan2d')).status).toBe(401);
});

test('plan over 10 MB is rejected with 413 file_too_large', async () => {
  const big = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]);
  const r = await upload('plan2d', big, 'big.png');
  expect(r.status).toBe(413);
  expect(r.body.error).toBe('file_too_large');
  expect(filesInUploads()).toHaveLength(0);
});

test('glb requires glTF magic and is served as model/gltf-binary', async () => {
  expect((await upload('model3d', Buffer.from('nope nope nope'), 'm.glb')).status).toBe(400);
  expect((await upload('model3d', PNG, 'm.glb')).status).toBe(400);
  const ok = await upload('model3d', GLB, 'm.glb');
  expect(ok.status).toBe(200);
  expect(ok.body.room.model3d_path).toMatch(/\.glb$/);
  const g = await request(app).get('/api/rooms/1/model3d').set('Cookie', viewer);
  expect(g.status).toBe(200);
  expect(g.headers['content-type']).toBe('model/gltf-binary');
});

test('model over 30 MB is rejected with 413', async () => {
  const big = Buffer.concat([GLB, Buffer.alloc(30 * 1024 * 1024)]);
  const r = await upload('model3d', big, 'big.glb');
  expect(r.status).toBe(413);
  expect(r.body.error).toBe('file_too_large');
});

test('upload without a file field returns 400 invalid_file_type; unknown room 404', async () => {
  const none = await request(app).post('/api/rooms/1/plan2d').set('Cookie', admin);
  expect(none.status).toBe(400);
  expect((await upload('plan2d', PNG, 'p.png').then(() =>
    request(app).post('/api/rooms/99/plan2d').set('Cookie', admin).attach('file', PNG, 'p.png'))).status).toBe(404);
});

test('GET returns 404 when nothing uploaded', async () => {
  expect((await request(app).get('/api/rooms/1/plan2d').set('Cookie', viewer)).status).toBe(404);
});

test('DELETE removes the file, clears the column, audits; staff gets 403', async () => {
  await upload('plan2d', PNG, 'p.png');
  expect((await request(app).delete('/api/rooms/1/plan2d').set('Cookie', staff)).status).toBe(403);
  const d = await request(app).delete('/api/rooms/1/plan2d').set('Cookie', admin);
  expect(d.status).toBe(204);
  expect(filesInUploads()).toHaveLength(0);
  expect(db.prepare('SELECT plan2d_path FROM rooms WHERE id = 1').get().plan2d_path).toBeNull();
  expect(db.prepare("SELECT 1 FROM audit_log WHERE action = 'floorplan.plan2d.delete'").all()).toHaveLength(1);
});

test('PATCH /api/rooms/:id accepts scene fields and validates them', async () => {
  const ok = await request(app).patch('/api/rooms/1').set('Cookie', admin)
    .send({ model3d_scale: 2.5, model3d_rotation_y: 1.57, model3d_offset_x: -1, model3d_offset_z: 0.5, model3d_offset_y: -0.2, builtin_scene: null });
  expect(ok.status).toBe(200);
  expect(ok.body.room).toMatchObject({ model3d_scale: 2.5, model3d_rotation_y: 1.57, model3d_offset_x: -1, model3d_offset_y: -0.2, builtin_scene: null });
  const back = await request(app).patch('/api/rooms/1').set('Cookie', admin).send({ builtin_scene: 'co_working' });
  expect(back.body.room.builtin_scene).toBe('co_working');
  expect((await request(app).patch('/api/rooms/1').set('Cookie', admin).send({ builtin_scene: 'other' })).status).toBe(400);
  expect((await request(app).patch('/api/rooms/1').set('Cookie', admin).send({ model3d_offset_y: 5000 })).status).toBe(400);
  expect((await request(app).patch('/api/rooms/1').set('Cookie', admin).send({ model3d_scale: 0 })).status).toBe(400);
  expect((await request(app).patch('/api/rooms/1').set('Cookie', admin).send({ plan2d_path: '../x' })).status).toBe(400);
});

function binary(res, cb) {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

// g3-floorplan part 1: the alignment goes up in the SAME request as the model, so a model never exists on the server without it
test('model3d upload can carry its alignment in the same multipart request (atomic)', async () => {
  const r = await request(app).post('/api/rooms/1/model3d').set('Cookie', admin)
    .field('scale', '1.5').field('rotation_y', '90').field('offset_x', '12.09').field('offset_y', '0.15').field('offset_z', '3.305')
    .attach('file', GLB, 'm.glb');
  expect(r.status).toBe(200);
  expect(r.body.room).toMatchObject({ model3d_scale: 1.5, model3d_rotation_y: 90, model3d_offset_x: 12.09, model3d_offset_y: 0.15, model3d_offset_z: 3.305 });
  expect(r.body.room.model3d_path).toMatch(/\.glb$/);
  const got = await request(app).get('/api/rooms').set('Cookie', admin);
  expect(got.body.rooms.find((x) => x.id === 1)).toMatchObject({ model3d_offset_x: 12.09, model3d_scale: 1.5 });
});

test('model3d upload with an out-of-range alignment is rejected and stores nothing', async () => {
  const r = await request(app).post('/api/rooms/1/model3d').set('Cookie', admin).field('scale', '0').attach('file', GLB, 'm.glb');
  expect(r.status).toBe(400);
  expect(filesInUploads()).toHaveLength(0);
  const r2 = await request(app).post('/api/rooms/1/model3d').set('Cookie', admin).field('offset_x', 'abc').attach('file', GLB, 'm.glb');
  expect(r2.status).toBe(400);
  const r3 = await request(app).post('/api/rooms/1/model3d').set('Cookie', admin).field('bogus', '1').attach('file', GLB, 'm.glb');
  expect(r3.status).toBe(400);
  expect(filesInUploads()).toHaveLength(0);
});

test('model3d upload without alignment fields leaves the stored alignment as it was', async () => {
  const r = await upload('model3d', GLB, 'm.glb');
  expect(r.status).toBe(200);
  expect(r.body.room).toMatchObject({ model3d_scale: 1, model3d_offset_x: 0 });
});

test('plan2d upload still takes no extra fields', async () => {
  const r = await request(app).post('/api/rooms/1/plan2d').set('Cookie', admin).field('scale', '2').attach('file', PNG, 'p.png');
  expect(r.status).toBe(400);
});
