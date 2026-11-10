import { test, expect } from 'vitest';
import { openDb, runMigrations } from '../../src/core/db.js';
import { createSettingsRepo } from '../../src/modules/settings/repo.js';

function repo() {
  const db = openDb(':memory:');
  runMigrations(db);
  return createSettingsRepo(db);
}

test('setMany writes all keys', () => {
  const s = repo();
  s.setMany({ temp_min: 20, temp_max: 25 });
  expect(s.getPublic()).toEqual({ temp_min: 20, temp_max: 25, coverage_min_pct: 50 });
});

test('setMany is atomic: if one key fails nothing is written', () => {
  const s = repo();
  const before = s.getPublic();
  expect(() => s.setMany({ temp_min: 20, temp_max: 10n })).toThrow(); // BigInt cannot be JSON-serialised
  expect(s.getPublic()).toEqual(before);
});
