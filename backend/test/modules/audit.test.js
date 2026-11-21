import { test, expect } from 'vitest';
import { openDb, runMigrations } from '../../src/core/db.js';
import { createAuditLog } from '../../src/modules/audit/log.js';

function audit() {
  const db = openDb(':memory:');
  runMigrations(db);
  return createAuditLog(db);
}

test('list returns newest first, limited, with parsed detail', () => {
  const a = audit();
  a.write({ userId: null, ip: '1.1.1.1', action: 'a1' });
  a.write({ userId: null, ip: null, action: 'a2', detail: { x: 'ไทย' } });
  a.write({ userId: null, ip: null, action: 'a3', detail: { y: 2 } });
  const rows = a.list({ limit: 2 });
  expect(rows).toHaveLength(2);
  expect(rows.map((r) => r.action)).toEqual(['a3', 'a2']);
  expect(rows[0].detail).toEqual({ y: 2 });
  expect(rows[1].detail).toEqual({ x: 'ไทย' });
});

test('limit is capped at 500', () => {
  const a = audit();
  for (let i = 0; i < 501; i++) a.write({ userId: null, ip: null, action: 'x' });
  expect(a.list({ limit: 10000 })).toHaveLength(500);
});

test('before filters by id', () => {
  const a = audit();
  for (let i = 0; i < 3; i++) a.write({ userId: null, ip: null, action: 'x' + i });
  const all = a.list({ limit: 10 });
  const older = a.list({ limit: 10, before: all[0].id });
  expect(older.map((r) => r.action)).toEqual(['x1', 'x0']);
});

test('list filters by action, user, date range and combines with before', () => {
  const a = audit();
  a.write({ userId: null, action: 'p' });
  a.write({ userId: null, action: 'q' });
  a.write({ userId: null, action: 'p' });
  expect(a.list({ limit: 10, action: 'p' }).map((r) => r.action)).toEqual(['p', 'p']);
  const all = a.list({ limit: 10 });
  expect(a.list({ limit: 10, action: 'p', before: all[0].id }).map((r) => r.id)).toEqual([all[2].id]);
  expect(a.list({ limit: 10, from: Date.now() + 10_000 })).toEqual([]);
  expect(a.list({ limit: 10, to: 0 })).toEqual([]);
  expect(a.list({ limit: 10, userId: 999 })).toEqual([]);
});

test('actions() returns distinct actions sorted', () => {
  const a = audit();
  for (const x of ['b', 'a', 'b']) a.write({ userId: null, action: x });
  expect(a.actions()).toEqual(['a', 'b']);
});

test('an entry about a sensor carries its name (the MAC when it has none); other entries do not', () => {
  const db = openDb(':memory:');
  runMigrations(db);
  const a = createAuditLog(db);
  db.prepare("INSERT INTO sensors(id, mac, name) VALUES (1, 'aabbccddeeff', 'ห้อง A'), (2, 'a4c138ea7953', NULL)").run();
  a.write({ userId: null, ip: null, action: 'calibration.discard', detail: { sessionId: 3, sensorId: 1 } });
  a.write({ userId: null, ip: null, action: 'calibration.reset', detail: { sensorId: 2 } });
  a.write({ userId: null, ip: null, action: 'calibration.reset', detail: { sensorId: 99 } });
  a.write({ userId: null, ip: null, action: 'x.y', detail: { id: 1 } });
  const names = a.list({ limit: 10 }).map((e) => e.sensor_name);
  expect(names).toEqual([undefined, undefined, 'a4c138ea7953', 'ห้อง A']);
});
