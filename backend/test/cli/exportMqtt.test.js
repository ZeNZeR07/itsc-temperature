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
