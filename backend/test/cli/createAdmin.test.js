import { test, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminCli } from '../../src/cli/createAdmin.js';
import { openDb, runMigrations } from '../../src/core/db.js';
import { createUsersRepo } from '../../src/modules/auth/users.js';
import { verifyPassword } from '../../src/modules/auth/password.js';

const dirs = [];
function setup(extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'itsc-cli-'));
  dirs.push(dir);
  const env = { DB_PATH: path.join(dir, 'x.sqlite'), ...extraEnv };
  const io = { stdout: { write: vi.fn() }, prompt: vi.fn(async () => { throw new Error('should not prompt'); }) };
  return { env, io };
}
function lookup(env, username) {
  const db = openDb(env.DB_PATH);
  try {
    runMigrations(db);
    return createUsersRepo(db).findByUsername(username);
  } finally {
    db.close();
  }
}
afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true });
});

test('creates an admin from ADMIN_PASSWORD and returns 0', async () => {
  const { env, io } = setup({ ADMIN_PASSWORD: 'a-long-enough-password' });
  const code = await createAdminCli(['--username', 'Admin', '--display-name', 'ผู้ดูแลระบบ'], env, io);
  expect(code).toBe(0);
  const row = lookup(env, 'admin');
  expect(row).toMatchObject({ role: 'admin', display_name: 'ผู้ดูแลระบบ', active: 1 });
  expect(await verifyPassword('a-long-enough-password', row.password_hash)).toBe(true);
  expect(row.password_hash.startsWith('$2b$12$')).toBe(true);
}, 20000);

test('password from prompt when ADMIN_PASSWORD is unset', async () => {
  const { env, io } = setup();
  io.prompt = vi.fn(async () => 'prompted-password-123');
  expect(await createAdminCli(['--username', 'boss'], env, io)).toBe(0);
  expect(io.prompt).toHaveBeenCalledWith(expect.any(String), { hidden: true });
  expect(lookup(env, 'boss').role).toBe('admin');
}, 20000);

test('password shorter than 10 returns 1 and creates nothing', async () => {
  const { env, io } = setup({ ADMIN_PASSWORD: 'short' });
  expect(await createAdminCli(['--username', 'admin'], env, io)).toBe(1);
  expect(lookup(env, 'admin')).toBeUndefined();
});

test('missing or invalid username returns 1', async () => {
  const { env, io } = setup({ ADMIN_PASSWORD: 'a-long-enough-password' });
  expect(await createAdminCli([], env, io)).toBe(1);
  expect(await createAdminCli(['--username', 'Bad Name!'], env, io)).toBe(1);
});

test('duplicate username returns 2', async () => {
  const { env, io } = setup({ ADMIN_PASSWORD: 'a-long-enough-password' });
  expect(await createAdminCli(['--username', 'admin'], env, io)).toBe(0);
  expect(await createAdminCli(['--username', 'admin'], env, io)).toBe(2);
}, 20000);
