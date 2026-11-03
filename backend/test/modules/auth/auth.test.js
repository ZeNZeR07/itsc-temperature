import { test, expect, beforeEach } from 'vitest';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { createAuditLog } from '../../../src/modules/audit/log.js';
import { hashPassword, verifyPassword } from '../../../src/modules/auth/password.js';
import { createUsersRepo } from '../../../src/modules/auth/users.js';
import { createSessionsRepo } from '../../../src/modules/auth/sessions.js';
import { createAuthService, MAX_FAILED, LOCK_MS } from '../../../src/modules/auth/service.js';

const PW = 'correct-horse-battery';
let db, audit, users, sessions, clock, auth;

beforeEach(async () => {
  db = openDb(':memory:');
  runMigrations(db);
  audit = createAuditLog(db);
  clock = { t: 1_700_000_000_000 };
  const now = () => clock.t;
  users = createUsersRepo(db, { rounds: 4 });
  sessions = createSessionsRepo(db, { now });
  auth = createAuthService({ users, sessions, audit, now });
  await users.create({ username: 'Admin', displayName: 'ผู้ดูแล', password: PW, role: 'admin' });
});

const auditActions = () => db.prepare('select action from audit_log order by id').all().map((r) => r.action);

test('hash then verify', async () => {
  const h = await hashPassword('secret-pass-1', 4);
  expect(await verifyPassword('secret-pass-1', h)).toBe(true);
  expect(await verifyPassword('wrong', h)).toBe(false);
});

test('default bcrypt cost is 12', async () => {
  const h = await hashPassword('x');
  expect(h.startsWith('$2b$12$')).toBe(true);
});

test('created/listed users never expose password hash', async () => {
  const u = await users.create({ username: 'bob', displayName: 'Bob', password: PW, role: 'viewer' });
  for (const obj of [u, ...users.list(), users.findById(u.id) && users.list()[0]]) {
    expect(obj).not.toHaveProperty('password_hash');
    expect(obj).not.toHaveProperty('passwordHash');
  }
  expect(u).toEqual({ id: u.id, username: 'bob', displayName: 'Bob', role: 'viewer', active: true });
});

test('duplicate username (case-insensitive) throws', async () => {
  await expect(users.create({ username: 'ADMIN', displayName: 'x', password: PW, role: 'staff' })).rejects.toThrow();
  expect(users.count()).toBe(1);
});

test('update changes fields and password', async () => {
  const u = users.findByUsername('admin');
  const upd = await users.update(u.id, { displayName: 'ใหม่', role: 'staff', active: false, password: 'another-long-pass' });
  expect(upd).toEqual({ id: u.id, username: 'admin', displayName: 'ใหม่', role: 'staff', active: false });
  expect(await verifyPassword('another-long-pass', users.findByUsername('admin').password_hash)).toBe(true);
});

test('login normalizes username (case + whitespace) — Review Focus 1', async () => {
  const r = await auth.login(' Admin ', PW, '1.2.3.4');
  expect(r.ok).toBe(true);
  expect(r.user).toMatchObject({ username: 'admin', role: 'admin' });
  expect(r.user).not.toHaveProperty('password_hash');
  expect(sessions.get(r.sessionId)).toMatchObject({ userId: r.user.id });
});

test('locks after 5 failures; correct password still rejected identically; unlocks after 15 min — Review Focus 2', async () => {
  expect(MAX_FAILED).toBe(5);
  expect(LOCK_MS).toBe(15 * 60 * 1000);
  const wrong = [];
  for (let i = 0; i < 5; i++) wrong.push(await auth.login('admin', 'nope-nope-nope', 'ip'));
  const locked = await auth.login('admin', PW, 'ip');
  expect(locked).toEqual({ ok: false, error: 'invalid_credentials' });
  expect(locked).toEqual(wrong[0]);
  clock.t += LOCK_MS - 1;
  expect((await auth.login('admin', PW, 'ip')).ok).toBe(false);
  clock.t += 2;
  expect((await auth.login('admin', PW, 'ip')).ok).toBe(true);
});

test('unknown user returns same error as wrong password', async () => {
  const a = await auth.login('ghost', 'whatever-long', 'ip');
  const b = await auth.login('admin', 'whatever-long', 'ip');
  expect(a).toEqual({ ok: false, error: 'invalid_credentials' });
  expect(JSON.stringify(a)).toBe(JSON.stringify(b));
});

test('inactive user cannot log in', async () => {
  const u = users.findByUsername('admin');
  await users.update(u.id, { active: false });
  expect((await auth.login('admin', PW, 'ip')).ok).toBe(false);
});

test('successful login resets failed_logins', async () => {
  await auth.login('admin', 'bad-bad-bad-bad', 'ip');
  await auth.login('admin', 'bad-bad-bad-bad', 'ip');
  expect(users.findByUsername('admin').failed_logins).toBe(2);
  expect((await auth.login('admin', PW, 'ip')).ok).toBe(true);
  expect(users.findByUsername('admin').failed_logins).toBe(0);
});

test('exactly one audit row per login call', async () => {
  await auth.login('admin', PW, 'ip');
  expect(auditActions()).toEqual(['auth.login_success']);
  await auth.login('admin', 'wrong-wrong-wrong', 'ip');
  await auth.login('ghost', 'wrong-wrong-wrong', 'ip');
  expect(auditActions()).toEqual(['auth.login_success', 'auth.login_failed', 'auth.login_failed']);
});

test('audit rows never contain the password', async () => {
  await auth.login('admin', 'secret-attempt-xyz', 'ip');
  const rows = db.prepare('select detail from audit_log').all();
  expect(JSON.stringify(rows)).not.toContain('secret-attempt-xyz');
});

test('session id is 256-bit base64url; expires after ttl and is deleted', () => {
  const u = users.findByUsername('admin');
  const s = sessions.create(u.id);
  expect(s.id).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(s.expiresAt).toBe(clock.t + 12 * 3600 * 1000);
  expect(sessions.get(s.id)).toEqual({ userId: u.id, expiresAt: s.expiresAt });
  clock.t += 12 * 3600 * 1000 + 1;
  expect(sessions.get(s.id)).toBeNull();
  expect(db.prepare('select count(*) c from sessions').get().c).toBe(0);
});

test('destroy and destroyAllForUser', () => {
  const u = users.findByUsername('admin');
  const a = sessions.create(u.id), b = sessions.create(u.id), c = sessions.create(u.id);
  sessions.destroy(a.id);
  expect(sessions.get(a.id)).toBeNull();
  sessions.destroyAllForUser(u.id);
  expect(sessions.get(b.id)).toBeNull();
  expect(sessions.get(c.id)).toBeNull();
});

test('logout destroys the session', async () => {
  const r = await auth.login('admin', PW, 'ip');
  auth.logout(r.sessionId);
  expect(sessions.get(r.sessionId)).toBeNull();
});
