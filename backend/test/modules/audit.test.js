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
