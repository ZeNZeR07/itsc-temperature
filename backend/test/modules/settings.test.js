import { test, expect } from 'vitest';
import { openDb, runMigrations } from '../../src/core/db.js';
import { createSettingsRepo } from '../../src/modules/settings/repo.js';

function repo() {
  const db = openDb(':memory:');
  runMigrations(db);
  return createSettingsRepo(db);
}

test('getPublic returns thresholds from seeded db', () => {
  expect(repo().getPublic()).toEqual({ temp_min: 18, temp_max: 26, coverage_min_pct: 50 });
});

test('set then get round-trips JSON values', () => {
  const s = repo();
  s.set('temp_max', 27);
  expect(s.get('temp_max')).toBe(27);
  s.set('telegram_chat_id', '-100123');
  expect(s.get('telegram_chat_id')).toBe('-100123');
  expect(s.getPublic().temp_max).toBe(27);
});

test('getAll returns parsed map; get of unknown key is undefined', () => {
  const s = repo();
  expect(s.getAll()).toMatchObject({ temp_min: 18, snapshot_max_files: 2000, telegram_chat_id: null });
  expect(s.get('nope')).toBeUndefined();
});
