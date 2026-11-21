import { test, expect } from 'vitest';
import request from 'supertest';
import { makeApp, seedUsers, loginCookie, PW } from './helpers.js';

test('login sets HttpOnly SameSite=Lax Secure cookie with Max-Age=43200', async () => {
  const { app, users } = makeApp();
  await seedUsers(users);
  const res = await request(app).post('/api/auth/login').send({ username: 'admin', password: PW });
  expect(res.status).toBe(200);
  expect(res.body.user).toMatchObject({ username: 'admin', role: 'admin' });
  const c = res.headers['set-cookie'][0];
  expect(c).toMatch(/^sid=/);
  expect(c).toContain('HttpOnly');
  expect(c).toContain('SameSite=Lax');
  expect(c).toContain('Secure');
  expect(c).toContain('Max-Age=43200');
});

test('cookieSecure:false omits Secure', async () => {
  const { app, users } = makeApp({ cookieSecure: false });
  await seedUsers(users);
  const res = await request(app).post('/api/auth/login').send({ username: 'admin', password: PW });
  expect(res.headers['set-cookie'][0]).not.toContain('Secure');
});

test('wrong password → 401 invalid_credentials; bad body → 400', async () => {
  const { app, users } = makeApp();
  await seedUsers(users);
  const bad = await request(app).post('/api/auth/login').send({ username: 'admin', password: 'nope' });
  expect(bad.status).toBe(401);
  expect(bad.body).toEqual({ error: 'invalid_credentials' });
  const inv = await request(app).post('/api/auth/login').send({ username: 5 });
  expect(inv.status).toBe(400);
  expect(inv.body.error).toBe('validation_error');
});

test('/api/auth/me without cookie → 401; with cookie → user', async () => {
  const { app, users } = makeApp();
  await seedUsers(users);
  const none = await request(app).get('/api/auth/me');
  expect(none.status).toBe(401);
  expect(none.body).toEqual({ error: 'unauthenticated' });
  const cookie = await loginCookie(app, 'viewer');
  const me = await request(app).get('/api/auth/me').set('Cookie', cookie);
  expect(me.status).toBe(200);
  expect(me.body.user).toMatchObject({ username: 'viewer', role: 'viewer' });
  expect(JSON.stringify(me.body)).not.toMatch(/hash/i);
});

test('logout → 204 and session is dead', async () => {
  const { app, users } = makeApp();
  await seedUsers(users);
  const cookie = await loginCookie(app, 'viewer');
  const out = await request(app).post('/api/auth/logout').set('Cookie', cookie);
  expect(out.status).toBe(204);
  expect(out.headers['set-cookie'][0]).toMatch(/^sid=;/);
  expect((await request(app).get('/api/auth/me').set('Cookie', cookie)).status).toBe(401);
});

test('RBAC: viewer 403 and staff 403 on GET /api/users; admin 200 without hashes', async () => {
  const { app, users } = makeApp();
  await seedUsers(users);
  const v = await request(app).get('/api/users').set('Cookie', await loginCookie(app, 'viewer'));
  expect(v.status).toBe(403);
  expect(v.body).toEqual({ error: 'forbidden' });
  expect((await request(app).get('/api/users').set('Cookie', await loginCookie(app, 'staff'))).status).toBe(403);
  const a = await request(app).get('/api/users').set('Cookie', await loginCookie(app, 'admin'));
  expect(a.status).toBe(200);
  expect(a.body.users).toHaveLength(3);
  expect(JSON.stringify(a.body)).not.toMatch(/hash/i);
});

test('POST /api/users validates role, username, password length', async () => {
  const { app, users } = makeApp();
  await seedUsers(users);
  const cookie = await loginCookie(app, 'admin');
  const post = (b) => request(app).post('/api/users').set('Cookie', cookie).send(b);
  const ok = { username: 'new.user', displayName: 'N', password: 'long-enough-pw', role: 'staff' };
  const r1 = await post({ ...ok, role: 'root' });
  expect(r1.status).toBe(400);
  expect(r1.body.error).toBe('validation_error');
  expect((await post({ ...ok, username: 'Bad Name' })).status).toBe(400);
  expect((await post({ ...ok, username: 'ab' })).status).toBe(400);
  expect((await post({ ...ok, password: 'short' })).status).toBe(400);
  const created = await post(ok);
  expect(created.status).toBe(201);
  expect(created.body.user).toMatchObject({ username: 'new.user', role: 'staff', active: true });
  expect((await post(ok)).status).toBe(409);
});

test('Thai displayName round-trips exactly — Review Focus 3', async () => {
  const { app, users } = makeApp();
  await seedUsers(users);
  const cookie = await loginCookie(app, 'admin');
  const name = 'นพคุณ ชมภูไชยเกิด';
  const created = await request(app).post('/api/users').set('Cookie', cookie)
    .send({ username: 'nopakhun', displayName: name, password: 'long-enough-pw', role: 'viewer' });
  expect(created.status).toBe(201);
  expect(created.body.user.displayName).toBe(name);
  const list = await request(app).get('/api/users').set('Cookie', cookie);
  expect(list.body.users.find((u) => u.username === 'nopakhun').displayName).toBe(name);
  const me = await request(app).get('/api/auth/me').set('Cookie', await loginCookie(app, 'nopakhun', 'long-enough-pw'));
  expect(me.body.user.displayName).toBe(name);
});

test('admin cannot demote or deactivate themselves', async () => {
  const { app, users } = makeApp();
  const { admin } = await seedUsers(users);
  const cookie = await loginCookie(app, 'admin');
  const r = await request(app).patch(`/api/users/${admin.id}`).set('Cookie', cookie).send({ role: 'viewer' });
  expect(r.status).toBe(400);
  expect(r.body).toEqual({ error: 'cannot_modify_self' });
  const r2 = await request(app).patch(`/api/users/${admin.id}`).set('Cookie', cookie).send({ active: false });
  expect(r2.status).toBe(400);
  const r3 = await request(app).patch(`/api/users/${admin.id}`).set('Cookie', cookie).send({ displayName: 'ชื่อใหม่' });
  expect(r3.status).toBe(200);
  expect(r3.body.user.displayName).toBe('ชื่อใหม่');
});

test('PATCH unknown user → 404; empty body → 400', async () => {
  const { app, users } = makeApp();
  const { viewer } = await seedUsers(users);
  const cookie = await loginCookie(app, 'admin');
  expect((await request(app).patch('/api/users/9999').set('Cookie', cookie).send({ role: 'staff' })).status).toBe(404);
  expect((await request(app).patch(`/api/users/${viewer.id}`).set('Cookie', cookie).send({})).status).toBe(400);
  expect((await request(app).patch('/api/users/abc').set('Cookie', cookie).send({ role: 'staff' })).status).toBe(400);
});

test('changing password or deactivating destroys that user’s sessions', async () => {
  const { app, users } = makeApp();
  const { viewer, staff } = await seedUsers(users);
  const admin = await loginCookie(app, 'admin');
  const vCookie = await loginCookie(app, 'viewer');
  const sCookie = await loginCookie(app, 'staff');
  expect((await request(app).get('/api/auth/me').set('Cookie', vCookie)).status).toBe(200);
  const r = await request(app).patch(`/api/users/${viewer.id}`).set('Cookie', admin).send({ password: 'brand-new-password' });
  expect(r.status).toBe(200);
  expect((await request(app).get('/api/auth/me').set('Cookie', vCookie)).status).toBe(401);
  expect((await request(app).post('/api/auth/login').send({ username: 'viewer', password: 'brand-new-password' })).status).toBe(200);
  await request(app).patch(`/api/users/${staff.id}`).set('Cookie', admin).send({ active: false });
  expect((await request(app).get('/api/auth/me').set('Cookie', sCookie)).status).toBe(401);
});

test('user changes are audited without passwords', async () => {
  const { app, users, db } = makeApp();
  const { viewer } = await seedUsers(users);
  const cookie = await loginCookie(app, 'admin');
  await request(app).post('/api/users').set('Cookie', cookie)
    .send({ username: 'zed', displayName: 'Z', password: 'secret-pw-12345', role: 'viewer' });
  await request(app).patch(`/api/users/${viewer.id}`).set('Cookie', cookie).send({ password: 'another-secret-99' });
  const rows = db.prepare("select action, detail from audit_log where action like 'users.%'").all();
  expect(rows.map((r) => r.action)).toEqual(['users.create', 'users.update']);
  expect(JSON.stringify(rows)).not.toMatch(/secret/);
});

test('foreign Origin on a mutating request → 403; matching Origin allowed', async () => {
  const { app, users } = makeApp();
  await seedUsers(users);
  const evil = await request(app).post('/api/auth/login').set('Origin', 'https://evil.example').send({ username: 'admin', password: PW });
  expect(evil.status).toBe(403);
  const cookie = await loginCookie(app, 'admin');
  const evil2 = await request(app).post('/api/users').set('Cookie', cookie).set('Origin', 'https://evil.example')
    .send({ username: 'abc', displayName: 'A', password: 'long-enough-pw', role: 'viewer' });
  expect(evil2.status).toBe(403);
  const good = await request(app).post('/api/auth/login').set('Origin', 'http://localhost:5173').send({ username: 'admin', password: PW });
  expect(good.status).toBe(200);
});

test('same-origin request by LAN / Tailscale IP is allowed; a foreign Origin with our Host is not', async () => {
  const { app, users } = makeApp();
  await seedUsers(users);
  const lan = await request(app).post('/api/auth/login')
    .set('Host', '192.168.2.111:5173').set('Origin', 'http://192.168.2.111:5173').send({ username: 'admin', password: PW });
  expect(lan.status).toBe(200);
  const evil = await request(app).post('/api/auth/login')
    .set('Host', '192.168.2.111:5173').set('Origin', 'http://evil.example').send({ username: 'admin', password: PW });
  expect(evil.status).toBe(403);
  const otherPort = await request(app).post('/api/auth/login')
    .set('Host', '192.168.2.111:5173').set('Origin', 'http://192.168.2.111:8080').send({ username: 'admin', password: PW });
  expect(otherPort.status).toBe(403);
});

test('g1 part 2: PUBLIC_BASE_URL is an IP — a phone opening the site by that IP, or by another IP of the machine, still works; a foreign site does not', async () => {
  const { app, users } = makeApp({ publicBaseUrl: 'http://192.168.137.1:5173' });
  await seedUsers(users);
  const login = (host, origin) => request(app).post('/api/auth/login').set('Host', host).set('Origin', origin).send({ username: 'admin', password: PW });
  expect((await login('192.168.137.1:5173', 'http://192.168.137.1:5173')).status).toBe(200); // the configured address
  expect((await login('100.101.102.103:5173', 'http://100.101.102.103:5173')).status).toBe(200); // Tailscale, via the same-origin rule
  expect((await login('localhost:5173', 'http://localhost:5173')).status).toBe(200); // the PC itself
  expect((await login('192.168.137.1:5173', 'https://evil.example')).status).toBe(403);
});

test('login rate limit: 11th attempt in a minute → 429', async () => {
  const { app } = makeApp();
  const statuses = [];
  for (let i = 0; i < 11; i++) {
    statuses.push((await request(app).post('/api/auth/login').send({ username: 'ghost', password: 'whatever-pw' })).status);
  }
  expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
  expect(statuses[10]).toBe(429);
});

test('sessions survive a restart (new app on same db) — Review Focus 4', async () => {
  const a = makeApp();
  await seedUsers(a.users);
  const cookie = await loginCookie(a.app, 'admin');
  const b = makeApp({}, a.db);
  const me = await request(b.app).get('/api/auth/me').set('Cookie', cookie);
  expect(me.status).toBe(200);
  expect(me.body.user.username).toBe('admin');
});

test('locked account: correct password still gets identical 401 — Review Focus 2', async () => {
  const { app, users } = makeApp();
  await seedUsers(users);
  let wrong;
  for (let i = 0; i < 5; i++) wrong = await request(app).post('/api/auth/login').send({ username: 'viewer', password: 'wrong-wrong-wrong' });
  const locked = await request(app).post('/api/auth/login').send({ username: 'viewer', password: PW });
  expect(locked.status).toBe(401);
  expect(locked.body).toEqual({ error: 'invalid_credentials' });
  expect(locked.body).toEqual(wrong.body);
  expect(locked.headers['set-cookie']).toBeUndefined();
});

test('GET /api/settings/public is public', async () => {
  const { app } = makeApp();
  const res = await request(app).get('/api/settings/public');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ temp_min: 18, temp_max: 26, coverage_min_pct: 50 });
});

test('GET /api/health', async () => {
  const { app } = makeApp();
  const res = await request(app).get('/api/health');
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ status: 'ok', db: true });
  expect(typeof res.body.uptimeS).toBe('number');
});

test('malformed JSON → 400, unknown api route → 404', async () => {
  const { app } = makeApp();
  const bad = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{oops');
  expect(bad.status).toBe(400);
  expect((await request(app).get('/api/nope')).status).toBe(404);
});
