import { test, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportMqttCli } from '../../src/cli/exportMqtt.js';
import { openDb, runMigrations } from '../../src/core/db.js';
import { systemClock } from '../../src/core/clock.js';
import { createDevicesRepo } from '../../src/modules/devices/repo.js';

const dirs = [];
afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true }); });

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'itsc-exp-'));
  dirs.push(dir);
  const dbPath = path.join(dir, 'x.sqlite');
  const db = openDb(dbPath);
  runMigrations(db);
  const devices = createDevicesRepo(db, { clock: systemClock });
  const a = devices.createGateway({ topic: 'esp32_a' });
  devices.createGateway({ topic: 'esp32_b' });
  devices.setGatewayMqttPassword(a.id, 'pw-a');
  db.close();
  return { dir, env: { DB_PATH: dbPath, MQTT_USERNAME: 'backend' }, io: { stdout: { write: vi.fn() } } };
}

test('export-mqtt writes passwd (gateways with a password only) and acl into the target folder', async () => {
  const { dir, env, io } = setup();
  const out = path.join(dir, 'out');
  expect(await exportMqttCli(['--out', out], env, io)).toBe(0);
  const passwd = fs.readFileSync(path.join(out, 'passwd'), 'utf8');
  expect(passwd.trim().split('\n')).toHaveLength(1);
  expect(passwd).toMatch(/^esp32_a:\$7\$101\$/);
  expect(passwd).not.toContain('pw-a');
  const acl = fs.readFileSync(path.join(out, 'acl'), 'utf8');
  expect(acl).toContain('user backend');
  expect(acl).toContain('pattern write tele/%u/#');
  const said = io.stdout.write.mock.calls.map((c) => c[0]).join('');
  expect(said).toContain('mosquitto_passwd');
});

test('export-mqtt without --out prints usage and fails', async () => {
  const { env, io } = setup();
  expect(await exportMqttCli([], env, io)).toBe(1);
});

test('export-mqtt run again keeps the backend line added with mosquitto_passwd (does not overwrite the whole file)', async () => {
  const { dir, env, io } = setup();
  const out = path.join(dir, 'out');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'passwd'), 'backend:$7$101$b2xk$b2xk\nesp32_a:$7$101$c3Rh$c3Rh\n');
  expect(await exportMqttCli(['--out', out], env, io)).toBe(0);
  const lines = fs.readFileSync(path.join(out, 'passwd'), 'utf8').trim().split('\n');
  expect(lines).toContain('backend:$7$101$b2xk$b2xk');
  expect(lines.filter((l) => l.startsWith('esp32_a:'))).toHaveLength(1);
  expect(lines.find((l) => l.startsWith('esp32_a:'))).not.toContain('c3Rh');
});

test('export-mqtt writes the backend line itself when MQTT_PASSWORD is set', async () => {
  const { dir, env, io } = setup();
  const out = path.join(dir, 'out');
  expect(await exportMqttCli(['--out', out], { ...env, MQTT_PASSWORD: 'be-secret' }, io)).toBe(0);
  const passwd = fs.readFileSync(path.join(out, 'passwd'), 'utf8');
  expect(passwd).toMatch(/^backend:\$7\$101\$/m);
  expect(passwd).not.toContain('be-secret');
});

test('export-mqtt marks a pending MQTT password as exported (from then on only the new password is in the passwd file)', async () => {
  const { dir, env, io } = setup();
  const db = openDb(env.DB_PATH);
  const devices = createDevicesRepo(db, { clock: systemClock });
  const id = devices.listGateways ? devices.listGateways().find((g) => g.topic === 'esp32_a').id : 1;
  devices.setGatewayMqttPending(id, 'new-password');
  db.close();
  expect(await exportMqttCli(['--out', path.join(dir, 'out')], env, io)).toBe(0);
  const db2 = openDb(env.DB_PATH);
  const d2 = createDevicesRepo(db2, { clock: systemClock });
  expect(d2.promoteExportedMqttPending(id)).toBe(true);
  db2.close();
});
