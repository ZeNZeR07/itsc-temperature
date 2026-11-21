import { test, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { createEventBus } from '../../../src/core/eventBus.js';
import { createFakeClock } from '../../../src/core/clock.js';
import { createSettingsRepo } from '../../../src/modules/settings/repo.js';
import { createRawWriter } from '../../../src/modules/storage/rawWriter.js';
import { createAggregator } from '../../../src/modules/storage/aggregator.js';
import { createRetention } from '../../../src/modules/storage/retention.js';
import { createSnapshotWriter } from '../../../src/modules/storage/snapshots.js';
import { createBackupJob } from '../../../src/modules/storage/backup.js';

const silent = { info() {}, warn() {}, error() {}, debug() {} };
const T0 = Date.UTC(2026, 10, 3, 3, 0, 0); // 10:00 Bangkok
let db, bus, clock, tmp;

beforeEach(() => {
  db = openDb(':memory:');
  runMigrations(db);
  db.prepare("INSERT INTO sensors(id, mac, name, state, room_id) VALUES (1,'aa','เซนเซอร์ A','active',1), (2,'bb','B','active',1)").run();
  bus = createEventBus();
  clock = createFakeClock(T0);
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'itsc-'));
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const reading = (over = {}) => ({ sensorId: 1, ts: T0, temp_raw: 24, temp: 24, humidity: 50, battery: 90, rssi: -60, ...over });

test('raw writer batches 150 readings into 150 rows after flush', async () => {
  const w = createRawWriter({ db, bus, clock, logger: silent });
  w.start();
  for (let i = 0; i < 150; i++) bus.emit('reading.corrected', reading({ ts: T0 + i }));
  await clock.advance(1000);
  expect(db.prepare('SELECT COUNT(*) c FROM readings_raw').get().c).toBe(150);
  expect(w.pending()).toBe(0);
  await w.stop();
});

test('raw writer flushes remaining on stop', async () => {
  const w = createRawWriter({ db, bus, clock, logger: silent });
  w.start();
  bus.emit('reading.corrected', reading());
  await w.stop();
  expect(db.prepare('SELECT COUNT(*) c FROM readings_raw').get().c).toBe(1);
});

test('raw writer retries failed batch and overflow drops oldest', async () => {
  const events = [];
  bus.on('storage.overflow', (p) => events.push(p));
  const w = createRawWriter({ db, bus, clock, logger: silent, maxBuffer: 3 });
  w.start();
  db.exec('ALTER TABLE readings_raw RENAME TO readings_raw_x');
  for (let i = 0; i < 5; i++) bus.emit('reading.corrected', reading({ ts: T0 + i }));
  expect(w.pending()).toBe(3);
  expect(events.length).toBeGreaterThan(0);
  await clock.advance(1000); // fails, rows stay
  expect(w.pending()).toBe(3);
  db.exec('ALTER TABLE readings_raw_x RENAME TO readings_raw');
  await clock.advance(1000);
  expect(w.pending()).toBe(0);
  expect(db.prepare('SELECT MIN(ts) m FROM readings_raw').get().m).toBe(T0 + 2);
  await w.stop();
});

test('closeMinute: duplicate-timestamp rows count in samples; idempotent; emits minute.closed', async () => {
  const w = createRawWriter({ db, bus, clock, logger: silent });
  w.start();
  const m = Math.floor(T0 / 60000) * 60000;
  bus.emit('reading.corrected', reading({ ts: m + 1000, temp: 24 }));
  bus.emit('reading.corrected', reading({ ts: m + 1000, temp: 25 })); // same ts duplicate
  bus.emit('reading.corrected', reading({ ts: m + 30000, temp: 26 }));
  await w.stop();
  const closed = [];
  bus.on('minute.closed', (p) => closed.push(p));
  const agg = createAggregator({ db, bus, clock });
  agg.closeMinute(m);
  agg.closeMinute(m);
  const rows = db.prepare('SELECT * FROM readings_1m').all();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ sensor_id: 1, ts_min: m, samples: 3, min: 24, max: 26 });
  expect(rows[0].avg).toBeCloseTo(25, 5);
  expect(closed).toEqual([{ tsMin: m }, { tsMin: m }]);
});

test('aggregator writes avg_raw (average of temp_raw) next to the calibrated avg for every minute', () => {
  const agg = createAggregator({ db, bus, clock });
  const m = Math.floor(T0 / 60000) * 60000;
  const ins = db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp) VALUES (?,1,?,?)');
  ins.run(m + 1000, 24.6, 24.1); ins.run(m + 20000, 24.8, 24.3); // offset -0.5
  agg.closeMinute(m);
  const row = db.prepare('SELECT avg, avg_raw FROM readings_1m').get();
  expect(row.avg).toBeCloseTo(24.2, 6);
  expect(row.avg_raw).toBeCloseTo(24.7, 6);
  agg.closeMinute(m); // INSERT OR REPLACE re-aggregates, still one row
  expect(db.prepare('SELECT COUNT(*) c FROM readings_1m').get().c).toBe(1);
});

test('aggregator timer closes previous minute at second 5', async () => {
  const closed = [];
  bus.on('minute.closed', (p) => closed.push(p.tsMin));
  const agg = createAggregator({ db, bus, clock });
  agg.start();
  await clock.advance(70_000);
  agg.stop();
  expect(closed.length).toBeGreaterThanOrEqual(1);
  for (const t of closed) expect(t % 60000).toBe(0);
});

test('retention removes 31-day-old raw but keeps 29-day-old', () => {
  const ins = db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp) VALUES (?,1,24,24)');
  const day = 86400000;
  ins.run(clock.now() - 31 * day);
  ins.run(clock.now() - 29 * day);
  db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, samples) VALUES (?,1,24,24,24,1)').run(clock.now() - 366 * day);
  const res = createRetention({ db, clock }).runOnce();
  expect(res.raw).toBe(1);
  expect(res.m1).toBe(1);
  expect(db.prepare('SELECT COUNT(*) c FROM readings_raw').get().c).toBe(1);
});

test('snapshot writes BOM csv with latest values and prunes to max files', () => {
  const settings = createSettingsRepo(db);
  db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp, humidity, battery) VALUES (?,1,24,24.5,50,90)').run(clock.now() - 10_000);
  db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp, humidity, battery) VALUES (?,1,24,99,50,90)').run(clock.now() - 1_000_000);
  const dir = path.join(tmp, 'snap');
  fs.mkdirSync(dir);
  for (let i = 0; i < 2003; i++) fs.writeFileSync(path.join(dir, `snapshot-2000${String(i).padStart(4, '0')}-000000.csv`), 'x');
  const w = createSnapshotWriter({ db, settings, clock, dir });
  const file = w.writeOnce();
  expect(path.basename(file)).toMatch(/^snapshot-20261103-100000\.csv$/);
  const text = fs.readFileSync(file, 'utf8');
  expect(text.charCodeAt(0)).toBe(0xfeff);
  expect(text).toContain('ts_iso,sensor_id,sensor_name,temp,humidity,battery');
  expect(text).toContain('เซนเซอร์ A');
  expect(text).toContain(',24.5,');
  expect(text).not.toContain('99');
  expect(fs.readdirSync(dir)).toHaveLength(2000);
  expect(fs.existsSync(file)).toBe(true);
}, 30_000); // writes ~2000 files: slow on a busy Windows disk

test('backup creates a readable db copy and keeps only 14', async () => {
  const dir = path.join(tmp, 'bk');
  fs.mkdirSync(dir);
  for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(dir, `itsc-2000010${String(i).padStart(2, '0')}.sqlite`), 'x');
  // backup needs a file-backed db
  const fileDb = openDb(path.join(tmp, 'live.sqlite'));
  runMigrations(fileDb);
  const job = createBackupJob({ db: fileDb, clock, dir, keep: 14 });
  const out = await job.runOnce();
  const copy = new Database(out, { readonly: true });
  expect(copy.prepare('SELECT COUNT(*) c FROM rooms').get().c).toBe(1);
  copy.close();
  expect(fs.readdirSync(dir).filter((f) => f.endsWith('.sqlite'))).toHaveLength(14);
  expect(job.last().file).toBe(out);
  fileDb.close();
});

test('raw writer drops only the readings of a sensor that no longer exists and keeps writing the rest', async () => {
  const w = createRawWriter({ db, bus, clock, logger: silent, maxBatch: 1000 });
  w.start();
  bus.emit('reading.corrected', reading({ sensorId: 1 }));
  bus.emit('reading.corrected', reading({ sensorId: 999 })); // hard-deleted sensor
  bus.emit('reading.corrected', reading({ sensorId: 2 }));
  await clock.advance(1000);
  expect(db.prepare('SELECT sensor_id FROM readings_raw ORDER BY sensor_id').all().map((r) => r.sensor_id)).toEqual([1, 2]);
  expect(w.pending()).toBe(0);
  await w.stop();
});

test('snapshot skips deleted sensors', () => {
  db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp) VALUES (?, 1, 24, 24), (?, 2, 25, 25)').run(T0, T0);
  db.prepare('UPDATE sensors SET deleted_at = 1 WHERE id = 2').run();
  const w = createSnapshotWriter({ db, settings: createSettingsRepo(db), clock, dir: tmp });
  const text = fs.readFileSync(w.writeOnce(), 'utf8');
  expect(text).toContain('เซนเซอร์ A');
  expect(text).not.toContain(',B,');
});

// ---- t17-system-status: backup status survives a restart, catches up a missed night, records failures ----
const openedDbs = [];
afterEach(() => { for (const d of openedDbs.splice(0)) d.close(); });
async function fileDb() {
  const d = openDb(path.join(tmp, 'live.sqlite'));
  runMigrations(d);
  openedDbs.push(d);
  return d;
}
const bkDir = () => { const d = path.join(tmp, 'bk17'); fs.mkdirSync(d, { recursive: true }); return d; };

test('backup last() after a restart falls back to the newest itsc-*.sqlite in the folder (time from its name, Bangkok)', async () => {
  const dir = bkDir();
  fs.writeFileSync(path.join(dir, 'itsc-20261101-023000.sqlite'), 'x');
  fs.writeFileSync(path.join(dir, 'itsc-20261103-023000.sqlite'), 'x');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  const job = createBackupJob({ db: await fileDb(), clock, dir });
  const last = job.last();
  expect(path.basename(last.file)).toBe('itsc-20261103-023000.sqlite');
  expect(last.at).toBe(Date.UTC(2026, 10, 2, 19, 30, 0)); // 02:30 Bangkok = 19:30 UTC the day before
  expect(last.count).toBe(2);
  expect(last.error).toBeNull();
});

test('backup last() with an empty/missing folder has no file', async () => {
  const job = createBackupJob({ db: await fileDb(), clock, dir: path.join(tmp, 'nope') });
  expect(job.last()).toMatchObject({ file: null, at: null, count: 0, error: null });
});

test('a failed backup is remembered (time + message) and cleared by the next success', async () => {
  const dir = bkDir();
  const good = await fileDb();
  const bad = { backup: async () => { throw new Error('disk full'); } };
  const failing = createBackupJob({ db: bad, clock, dir, logger: silent });
  await expect(failing.runOnce()).rejects.toThrow('disk full');
  expect(failing.last().error).toEqual({ at: T0, message: 'disk full' });
  const job = createBackupJob({ db: good, clock, dir, logger: silent });
  await job.runOnce();
  expect(job.last().error).toBeNull();
  expect(job.last().at).toBe(T0);
});

test('on start, a backup older than 24 h (or none) triggers one catch-up shortly after start, then the 02:30 schedule continues', async () => {
  const dir = bkDir();
  fs.writeFileSync(path.join(dir, 'itsc-20261101-023000.sqlite'), 'x'); // 2 days old
  const job = createBackupJob({ db: await fileDb(), clock, dir, logger: silent });
  job.start();
  expect(fs.readdirSync(dir)).toHaveLength(1); // not blocking startup
  await clock.advance(60_000);
  expect(fs.readdirSync(dir)).toHaveLength(2);
  expect(job.last().file).toMatch(/itsc-20261103-100030\.sqlite$/);
  // the regular schedule still fires at the next 02:30
  await clock.advance(17 * 3600_000);
  expect(fs.readdirSync(dir).filter((f) => f.startsWith('itsc-20261104-0230'))).toHaveLength(1);
  job.stop();
});

test('on start, a recent backup (< 24 h) does not trigger a catch-up', async () => {
  const dir = bkDir();
  fs.writeFileSync(path.join(dir, 'itsc-20261103-023000.sqlite'), 'x'); // 7.5 h before T0
  const job = createBackupJob({ db: await fileDb(), clock, dir, logger: silent });
  job.start();
  await clock.advance(5 * 60_000);
  expect(fs.readdirSync(dir)).toHaveLength(1);
  job.stop();
});

test('on start with no backup at all, a catch-up backup runs', async () => {
  const dir = path.join(tmp, 'empty-bk');
  const job = createBackupJob({ db: await fileDb(), clock, dir, logger: silent });
  job.start();
  await clock.advance(60_000);
  expect(fs.readdirSync(dir)).toHaveLength(1);
  job.stop();
});

test('runNow refuses a second backup while one is running', async () => {
  const dir = bkDir();
  let release;
  const slow = { backup: () => new Promise((r) => { release = r; }) };
  const job = createBackupJob({ db: slow, clock, dir, logger: silent });
  const first = job.runNow();
  expect(job.last().running).toBe(true);
  await expect(job.runNow()).rejects.toThrow('backup_running');
  release();
  await first;
  expect(job.last().running).toBe(false);
});

test('the 02:30 schedule and the catch-up never run while "Backup ตอนนี้" is running (runOnce refuses, nothing is overwritten)', async () => {
  const dir = bkDir();
  let release;
  const slow = { backup: () => new Promise((r) => { release = r; }) };
  const job = createBackupJob({ db: slow, clock, dir, logger: silent });
  const first = job.runNow();
  await expect(job.runOnce()).rejects.toThrow('backup_running');
  expect(job.last().error).toBeNull(); // refusing is not a failure
  release();
  await first;
});

test('a catch-up that fires while a manual backup is running is skipped quietly', async () => {
  const dir = bkDir();
  let calls = 0;
  let release;
  const slow = { backup: () => { calls++; return new Promise((r) => { release = r; }); } };
  const job = createBackupJob({ db: slow, clock, dir, logger: silent, catchUpDelayMs: 1000 });
  job.start();
  const manual = job.runNow(); // started before the catch-up timer fires
  await clock.advance(2000);
  expect(calls).toBe(1);
  release();
  await manual;
  job.stop();
});
