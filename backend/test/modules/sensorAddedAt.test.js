import { test, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, runMigrations } from '../../src/core/db.js';
import { createFakeClock } from '../../src/core/clock.js';
import { createDevicesRepo } from '../../src/modules/devices/repo.js';
import { createDeviceLifecycle } from '../../src/modules/devices/lifecycle.js';
import { createIncidentsService } from '../../src/modules/incidents/service.js';
import { createEventBus } from '../../src/core/eventBus.js';

const MIGRATIONS = path.resolve(import.meta.dirname, '../../migrations');

// The live dev DB applied an early 017 that had only added_at (no old_history) and recorded it as done: the next start must
// still get old_history, or the devices repo cannot even prepare its statements and the server does not start.
test('a DB that already applied the early 017 (added_at only) gets old_history from a later migration and boots', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  for (const f of fs.readdirSync(MIGRATIONS)) if (f < '017') fs.copyFileSync(path.join(MIGRATIONS, f), path.join(dir, f));
  fs.writeFileSync(path.join(dir, '017_sensor_added_at.sql'), 'ALTER TABLE sensors ADD COLUMN added_at INTEGER;\n');
  const db = openDb(':memory:');
  runMigrations(db, dir);
  expect(runMigrations(db).some((f) => f.startsWith('017_'))).toBe(false); // 017 is not run again
  const cols = db.prepare('PRAGMA table_info(sensors)').all().map((c) => c.name);
  expect(cols).toEqual(expect.arrayContaining(['added_at', 'old_history']));
  expect(() => createDevicesRepo(db, { clock: createFakeClock(1) })).not.toThrow();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('migration: added_at is backfilled from the audit log (latest add), else derived from id order', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  for (const f of fs.readdirSync(MIGRATIONS)) if (!f.startsWith('017_')) fs.copyFileSync(path.join(MIGRATIONS, f), path.join(dir, f));
  const db = openDb(':memory:');
  runMigrations(db, dir);
  const ins = db.prepare('INSERT INTO sensors(mac, name, state, registered) VALUES (?, ?, ?, ?)');
  const ids = ['a1', 'b2', 'c3', 'd4', 'e5'].map((m, i) => Number(ins.run(`a4c13800000${i}`, m, 'unassigned', 1).lastInsertRowid));
  const audit = db.prepare('INSERT INTO audit_log(at, user_id, action, detail) VALUES (?, 1, ?, ?)');
  audit.run(1000, 'devices.sensor.create', JSON.stringify({ id: ids[0] }));
  audit.run(2000, 'devices.sensor.create', JSON.stringify({ id: ids[1] }));
  audit.run(3000, 'devices.sensor.delete', JSON.stringify({ id: ids[1] }));
  audit.run(5000, 'devices.sensor.restore', JSON.stringify({ id: ids[1] })); // re-added: the LATEST add counts
  audit.run(4000, 'devices.sensor.update', JSON.stringify({ id: ids[3], fields: ['name'] })); // discovered one added via PATCH
  // ids[2] and ids[4] have no audit entry at all
  fs.copyFileSync(path.join(MIGRATIONS, fs.readdirSync(MIGRATIONS).find((f) => f.startsWith('017_'))), path.join(dir, fs.readdirSync(MIGRATIONS).find((f) => f.startsWith('017_'))));
  runMigrations(db, dir);
  const at = Object.fromEntries(db.prepare('SELECT id, added_at FROM sensors').all().map((r) => [r.id, r.added_at]));
  expect(at[ids[0]]).toBe(1000);
  expect(at[ids[1]]).toBe(5000);
  expect(at[ids[3]]).toBe(4000);
  // no audit entry: never earlier than the sensors before it, so the existing (id) order is kept among them
  expect(at[ids[2]]).toBeGreaterThanOrEqual(at[ids[1]] - 0);
  expect(at[ids[4]]).toBeGreaterThanOrEqual(at[ids[3]]);
  for (const v of Object.values(at)) expect(v).toEqual(expect.any(Number));
});

function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const clock = createFakeClock(1_000_000);
  const devices = createDevicesRepo(db, { clock });
  const lifecycle = createDeviceLifecycle({ db, devices, incidents: createIncidentsService({ db, bus: createEventBus(), clock }) });
  return { db, clock, devices, lifecycle };
}

test('createSensor stamps added_at; listSensors orders by it (then id)', async () => {
  const { clock, devices } = setup();
  const a = devices.createSensor({ mac: 'a4c138000001', name: 'A' });
  await clock.advance(1000);
  const b = devices.createSensor({ mac: 'a4c138000002', name: 'B' });
  expect(a.added_at).toBe(1_000_000);
  expect(b.added_at).toBe(1_001_000);
  expect(devices.listSensors().map((s) => s.name)).toEqual(['A', 'B']);
});

test('re-adding a deleted MAC gets a NEW added_at, so it goes after the sensors added meanwhile', async () => {
  const { db, clock, devices, lifecycle } = setup();
  const a = devices.createSensor({ mac: 'a4c138000001', name: 'A' });
  await clock.advance(1000);
  devices.createSensor({ mac: 'a4c138000002', name: 'B' });
  db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp) VALUES (1, ?, 25, 25)').run(a.id); // data => soft delete
  lifecycle.deleteSensor(a.id, null);
  await clock.advance(1000);
  const back = devices.createSensor({ mac: 'a4c138000001', name: 'A2' });
  expect(back.id).toBe(a.id);
  expect(back.added_at).toBe(1_002_000);
  expect(devices.listSensors().map((s) => s.name)).toEqual(['B', 'A2']);
});

test('a discovered sensor gets added_at when first heard and a new one when an admin adds it', async () => {
  const { clock, devices } = setup();
  const gw = devices.touchGateway('gw_1');
  const s = devices.ensureSensor({ mac: 'a4c138000009', gatewayId: gw.id, label: 'x' });
  expect(s.added_at).toBe(1_000_000);
  await clock.advance(5000);
  const added = devices.updateSensor(s.id, { name: 'โต๊ะ' });
  expect(added.registered).toBe(1);
  expect(added.added_at).toBe(1_005_000);
  await clock.advance(5000);
  expect(devices.updateSensor(s.id, { name: 'โต๊ะ 2' }).added_at).toBe(1_005_000); // later edits do not move it
});
