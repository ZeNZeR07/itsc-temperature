import { test, expect } from 'vitest';
import { openDb, runMigrations } from '../../src/core/db.js';

function fresh() {
  const db = openDb(':memory:');
  runMigrations(db);
  return db;
}

test('fresh db has every spec table', () => {
  const db = fresh();
  const names = db.prepare("select name from sqlite_master where type='table'").all().map((r) => r.name);
  for (const t of ['rooms', 'ac_units', 'gateways', 'sensors', 'readings_raw', 'readings_1m', 'ac_estimates_1m',
    'alert_rules', 'incidents', 'incident_events', 'calibration_sessions', 'calibration_points',
    'users', 'sessions', 'audit_log', 'settings', 'notification_queue', 'schema_migrations']) {
    expect(names).toContain(t);
  }
});

test('foreign keys are on', () => {
  expect(fresh().pragma('foreign_keys', { simple: true })).toBe(1);
});

test('re-running migrations is a no-op', () => {
  const db = fresh();
  expect(runMigrations(db)).toEqual([]);
});

test('seeds settings', () => {
  const db = fresh();
  const get = (k) => JSON.parse(db.prepare('select value from settings where key=?').get(k).value);
  expect(get('temp_min')).toBe(18);
  expect(get('temp_max')).toBe(26);
  expect(get('snapshot_interval_s')).toBe(300);
  expect(get('snapshot_max_files')).toBe(2000);
  expect(get('telegram_chat_id')).toBeNull();
});

test('seeds Co-Working room and 4 AC units', () => {
  const db = fresh();
  const room = db.prepare("select * from rooms where name='ITSC Corner Co-Working'").get();
  expect(room).toMatchObject({ width_m: 23.88, depth_m: 6.31, height_m: 3.2, open_time: '08:00', close_time: '20:00', open_days: '1,2,3,4,5' });
  const acs = db.prepare('select * from ac_units where room_id=? order by code').all(room.id);
  expect(acs.map((a) => a.x_m)).toEqual([2.985, 8.955, 14.925, 20.895]);
  expect(acs.map((a) => a.code)).toEqual(['AC-1', 'AC-2', 'AC-3', 'AC-4']);
  expect(acs.every((a) => a.y_m === 3.155)).toBe(true);
});

test('seeds alert_rules for all 7 rule keys with spec defaults', () => {
  const db = fresh();
  const rows = db.prepare('select * from alert_rules').all();
  expect(rows.map((r) => r.rule_key).sort()).toEqual([
    'ac_baseline_dev', 'ac_slow_cooldown', 'ac_zone_hotter', 'gateway_offline',
    'low_battery', 'sensor_offline', 'temp_out_of_range']);
  for (const r of rows) {
    expect(r.enabled).toBe(1);
    expect(r.repeat_max).toBe(0);
    expect(r.repeat_interval_min).toBe(30);
  }
  const p = (k) => JSON.parse(rows.find((r) => r.rule_key === k).params);
  expect(p('ac_zone_hotter')).toEqual({ delta_c: 1.5, duration_min: 30, clear_delta_c: 1.0, clear_min: 10, min_confidence: 0.3 });
  expect(p('temp_out_of_range')).toEqual({ consecutive_min: 3 });
  expect(p('sensor_offline')).toEqual({ after_s: 180, reopen_within_min: 10, notify_window_min: 10, never_grace_min: 60 });
  expect(p('gateway_offline')).toEqual({ after_s: 180, grace_s: 120, reopen_within_min: 10, notify_window_min: 10 });
  expect(p('low_battery')).toEqual({ below_pct: 20, clear_pct: 25 });
  expect(p('ac_baseline_dev')).toEqual({ delta_c: 2.0, duration_min: 30, baseline_days: 7, window_min: 15, min_days: 3, clear_delta_c: 1.0, clear_min: 10, min_confidence: 0.3 });
  expect(p('ac_slow_cooldown')).toEqual({ after_open_min: 60, min_confidence: 0.3 });
});

test('role check constraint rejects unknown role', () => {
  const db = fresh();
  expect(() => db.prepare("insert into users(username,display_name,password_hash,role) values('a','a','h','root')").run()).toThrow();
});

test('sensor state and incident state constraints', () => {
  const db = fresh();
  expect(() => db.prepare("insert into sensors(mac,state) values('aa','weird')").run()).toThrow();
  expect(() => db.prepare("insert into incidents(type,target_kind,target_id,state,opened_at) values('t','sensor',1,'weird',1)").run()).toThrow();
});

test('004_room_hours: seeded Co-Working becomes Mon-Fri 08:00-20:00, closed Sat/Sun', () => {
  const db = fresh();
  const rows = db.prepare('select weekday, open_time, close_time from room_hours where room_id = 1 order by weekday').all();
  expect(rows).toEqual([1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_time: '08:00', close_time: '20:00' })));
});

test('004_room_hours migrates every existing room and rejects bad weekdays / duplicates', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const migDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  for (const f of fs.readdirSync(migDir).filter((f) => f < '004')) fs.copyFileSync(path.join(migDir, f), path.join(tmp, f));
  const db = openDb(':memory:');
  runMigrations(db, tmp);
  const add = db.prepare('INSERT INTO rooms(id, name, width_m, depth_m, height_m, open_time, close_time, open_days) VALUES (?, ?, 5, 5, 3, ?, ?, ?)');
  add.run(2, 'Weekend', '09:00', '13:00', '6,7');
  add.run(3, 'No days', '09:00', '13:00', '');
  add.run(4, 'Dup days', '07:30', '16:30', '1,1,3');
  expect(runMigrations(db)[0]).toBe('004_room_hours.sql');
  const of = (id) => db.prepare('select weekday, open_time, close_time from room_hours where room_id = ? order by weekday').all(id);
  expect(of(2)).toEqual([{ weekday: 6, open_time: '09:00', close_time: '13:00' }, { weekday: 7, open_time: '09:00', close_time: '13:00' }]);
  expect(of(3)).toEqual([]);
  expect(of(4).map((r) => r.weekday)).toEqual([1, 3]);
  const ins = db.prepare('INSERT INTO room_hours(room_id, weekday, open_time, close_time) VALUES (?, ?, ?, ?)');
  expect(() => ins.run(2, 8, '08:00', '09:00')).toThrow();
  expect(() => ins.run(2, 6, '08:00', '09:00')).toThrow();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('005_sensor_registered marks existing assigned/active sensors registered and gateway-heard ones not', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const migDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  for (const f of fs.readdirSync(migDir).filter((f) => f < '005')) fs.copyFileSync(path.join(migDir, f), path.join(tmp, f));
  const db = openDb(':memory:');
  runMigrations(db, tmp);
  db.prepare("INSERT INTO rooms(id, name, width_m, depth_m, height_m) VALUES (99, 'R', 5, 5, 3)").run();
  const add = db.prepare('INSERT INTO sensors(mac, name, room_id, state) VALUES (?, ?, ?, ?)');
  add.run('m1', 'heard', null, 'unassigned');
  add.run('m2', 'in room', 99, 'active');
  add.run('m3', 'ignored', null, 'disabled');
  expect(runMigrations(db)[0]).toBe('005_sensor_registered.sql');
  const reg = Object.fromEntries(db.prepare('SELECT mac, registered FROM sensors').all().map((r) => [r.mac, r.registered]));
  expect(reg).toEqual({ m1: 0, m2: 1, m3: 1 });
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('006_ac_kind: existing ACs become cassette with no facing/height; kind is restricted to cassette|wall', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const migDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  for (const f of fs.readdirSync(migDir).filter((f) => f < '006')) fs.copyFileSync(path.join(migDir, f), path.join(tmp, f));
  const db = openDb(':memory:');
  runMigrations(db, tmp);
  expect(runMigrations(db).slice(0, 1)).toEqual(['006_ac_kind.sql']);
  const rows = db.prepare('SELECT kind, facing_deg, mount_height_m FROM ac_units').all();
  expect(rows).toHaveLength(4);
  for (const r of rows) expect(r).toEqual({ kind: 'cassette', facing_deg: null, mount_height_m: null });
  const ins = db.prepare('INSERT INTO ac_units(room_id, code, x_m, y_m, kind) VALUES (1, ?, 1, 1, ?)');
  expect(() => ins.run('W', 'wall')).not.toThrow();
  expect(() => ins.run('X', 'window')).toThrow();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('007_room_archive adds rooms.archived_at (NULL for existing centres)', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const migDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  for (const f of fs.readdirSync(migDir).filter((f) => f < '007')) fs.copyFileSync(path.join(migDir, f), path.join(tmp, f));
  const db = openDb(':memory:');
  runMigrations(db, tmp);
  expect(runMigrations(db)).toEqual(['007_room_archive.sql', '008_room_archive_sensors.sql', '009_room_archive_sensors_until.sql', '010_sensor_gateway_lifecycle.sql', '011_gateway_mqtt_and_sensor_gateways.sql', '012_gateway_delete.sql', '013_gateway_mqtt_pending.sql', '014_gateway_mqtt_pending_state.sql', '015_room_model_offset_y.sql', '016_flap_protection.sql', '017_sensor_added_at.sql', '018_sensor_old_history.sql', '019_coverage_min_pct.sql', '020_incident_event_channel.sql', '021_sensor_never_grace.sql', '022_readings_1m_avg_raw.sql']);
  expect(db.prepare('SELECT id, archived_at FROM rooms').all()).toEqual([{ id: 1, archived_at: null }]);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('008_room_archive_sensors creates room_archive_sensors (empty for existing centres)', () => {
  const db = openDb(':memory:');
  runMigrations(db);
  expect(db.prepare('SELECT COUNT(*) AS n FROM room_archive_sensors').get().n).toBe(0);
  expect(db.prepare("SELECT name FROM pragma_table_info('room_archive_sensors') ORDER BY cid").all().map((c) => c.name)).toEqual(['room_id', 'sensor_id', 'until_ts']);
});

test('010_sensor_gateway_lifecycle adds sensors.deleted_at and gateways.retired_at (NULL for existing rows); 012 renames it to deleted_at', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const migDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  for (const f of fs.readdirSync(migDir).filter((f) => f < '010')) fs.copyFileSync(path.join(migDir, f), path.join(tmp, f));
  const db = openDb(':memory:');
  runMigrations(db, tmp);
  db.prepare("INSERT INTO gateways(topic, name) VALUES ('gw', 'gw')").run();
  db.prepare("INSERT INTO sensors(mac, name) VALUES ('aa', 'aa')").run();
  expect(runMigrations(db)).toEqual(['010_sensor_gateway_lifecycle.sql', '011_gateway_mqtt_and_sensor_gateways.sql', '012_gateway_delete.sql', '013_gateway_mqtt_pending.sql', '014_gateway_mqtt_pending_state.sql', '015_room_model_offset_y.sql', '016_flap_protection.sql', '017_sensor_added_at.sql', '018_sensor_old_history.sql', '019_coverage_min_pct.sql', '020_incident_event_channel.sql', '021_sensor_never_grace.sql', '022_readings_1m_avg_raw.sql']);
  expect(db.prepare('SELECT deleted_at FROM sensors').all()).toEqual([{ deleted_at: null }]);
  expect(db.prepare('SELECT deleted_at FROM gateways').all()).toEqual([{ deleted_at: null }]);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('011_gateway_mqtt_and_sensor_gateways creates the credential and per-gateway tables (empty), and cascades on delete', () => {
  const db = openDb(':memory:');
  runMigrations(db);
  expect(db.prepare("SELECT name FROM pragma_table_info('gateway_credentials') ORDER BY cid").all().map((c) => c.name)).toEqual(['gateway_id', 'password_hash', 'set_at', 'pending_hash', 'pending_at', 'pending_exported_at', 'promoted_at']);
  expect(db.prepare("SELECT name FROM pragma_table_info('sensor_gateways') ORDER BY cid").all().map((c) => c.name)).toEqual(['sensor_id', 'gateway_id', 'rssi', 'last_seen']);
  db.prepare("INSERT INTO gateways(topic, name) VALUES ('gw', 'gw')").run();
  db.prepare("INSERT INTO gateway_credentials(gateway_id, password_hash, set_at) VALUES (1, 'h', 1)").run();
  db.prepare('DELETE FROM gateways').run();
  expect(db.prepare('SELECT COUNT(*) AS n FROM gateway_credentials').get().n).toBe(0);
});

test('012_gateway_delete: retired gateways become deleted (credentials + links gone, topic freed); live ones are untouched', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const migDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  for (const f of fs.readdirSync(migDir).filter((f) => f < '012')) fs.copyFileSync(path.join(migDir, f), path.join(tmp, f));
  const db = openDb(':memory:');
  runMigrations(db, tmp);
  db.prepare("INSERT INTO gateways(topic, name, retired_at) VALUES ('old', 'old', 5)").run();
  db.prepare("INSERT INTO gateways(topic, name) VALUES ('live', 'live')").run();
  db.prepare("INSERT INTO sensors(mac, name, gateway_id) VALUES ('aa', 'aa', 1)").run();
  db.prepare("INSERT INTO gateway_credentials(gateway_id, password_hash, set_at) VALUES (1, 'h', 1), (2, 'h', 1)").run();
  db.prepare("INSERT INTO sensor_gateways(sensor_id, gateway_id, rssi, last_seen) VALUES (1, 1, -50, 1), (1, 2, -60, 1)").run();
  expect(runMigrations(db)).toEqual(['012_gateway_delete.sql', '013_gateway_mqtt_pending.sql', '014_gateway_mqtt_pending_state.sql', '015_room_model_offset_y.sql', '016_flap_protection.sql', '017_sensor_added_at.sql', '018_sensor_old_history.sql', '019_coverage_min_pct.sql', '020_incident_event_channel.sql', '021_sensor_never_grace.sql', '022_readings_1m_avg_raw.sql']);
  expect(db.prepare('SELECT topic, deleted_at FROM gateways ORDER BY id').all()).toEqual([{ topic: 'old~deleted~1', deleted_at: 5 }, { topic: 'live', deleted_at: null }]);
  expect(db.prepare('SELECT gateway_id FROM gateway_credentials').all()).toEqual([{ gateway_id: 2 }]);
  expect(db.prepare('SELECT gateway_id FROM sensor_gateways').all()).toEqual([{ gateway_id: 2 }]);
  expect(db.prepare('SELECT gateway_id FROM sensors').get().gateway_id).toBeNull();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('016_flap_protection adds the flap params to existing offline rules without touching after_s', async () => {
  const db = openDb(':memory:');
  runMigrations(db, undefined); // everything
  db.prepare("UPDATE alert_rules SET params = '{\"after_s\":240}' WHERE rule_key IN ('gateway_offline','sensor_offline')").run();
  db.prepare("DELETE FROM schema_migrations WHERE name = '016_flap_protection.sql'").run();
  expect(runMigrations(db)).toEqual(['016_flap_protection.sql']);
  const p = (k) => JSON.parse(db.prepare('SELECT params FROM alert_rules WHERE rule_key = ?').get(k).params);
  expect(p('gateway_offline')).toEqual({ after_s: 240, grace_s: 120, reopen_within_min: 10, notify_window_min: 10 });
  expect(p('sensor_offline')).toEqual({ after_s: 240, reopen_within_min: 10, notify_window_min: 10 });
});

test('021_sensor_never_grace adds never_grace_min = 60 to sensor_offline only, keeping the other params', async () => {
  const db = openDb(':memory:');
  runMigrations(db);
  db.prepare("UPDATE alert_rules SET params = '{\"after_s\":240,\"reopen_within_min\":10,\"notify_window_min\":10}' WHERE rule_key = 'sensor_offline'").run();
  db.prepare("DELETE FROM schema_migrations WHERE name = '021_sensor_never_grace.sql'").run();
  expect(runMigrations(db)).toEqual(['021_sensor_never_grace.sql']);
  const p = (k) => JSON.parse(db.prepare('SELECT params FROM alert_rules WHERE rule_key = ?').get(k).params);
  expect(p('sensor_offline')).toEqual({ after_s: 240, reopen_within_min: 10, notify_window_min: 10, never_grace_min: 60 });
  expect(p('gateway_offline')).not.toHaveProperty('never_grace_min');
});

test('022_readings_1m_avg_raw adds avg_raw, fills it from the raw rows that still exist and leaves every old value untouched', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const migDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  for (const f of fs.readdirSync(migDir).filter((f) => f < '022')) fs.copyFileSync(path.join(migDir, f), path.join(tmp, f));
  const db = openDb(':memory:');
  runMigrations(db, tmp);
  db.prepare("INSERT INTO sensors(id, mac, name, state, room_id) VALUES (1,'aa','A','active',1), (2,'bb','B','active',1)").run();
  const M = 60_000;
  const t0 = Date.UTC(2026, 10, 3, 3, 0, 0);
  // minute t0: sensor 1 has raw rows (raw 24.6/24.8, calibrated 24.1/24.3 = offset -0.5); minute t0+M: no raw rows left (purged)
  const raw = db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp) VALUES (?,?,?,?)');
  raw.run(t0 + 1000, 1, 24.6, 24.1); raw.run(t0 + 31000, 1, 24.8, 24.3);
  raw.run(t0 + 2000, 2, 30, 30);
  const m1 = db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, avg_humidity, samples) VALUES (?,?,?,?,?,?,?)');
  m1.run(t0, 1, 24.2, 24.1, 24.3, 50, 2); m1.run(t0 + M, 1, 25, 24.9, 25.1, 51, 3); m1.run(t0, 2, 30, 30, 30, 40, 1);
  const before = db.prepare('SELECT ts_min, sensor_id, avg, min, max, avg_humidity, samples FROM readings_1m ORDER BY sensor_id, ts_min').all();
  expect(runMigrations(db)).toEqual(['022_readings_1m_avg_raw.sql']);
  const after = db.prepare('SELECT ts_min, sensor_id, avg, min, max, avg_humidity, samples, avg_raw FROM readings_1m ORDER BY sensor_id, ts_min').all();
  expect(after.map(({ avg_raw: _a, ...r }) => r)).toEqual(before); // nothing old changed
  expect(after[0].avg_raw).toBeCloseTo(24.7, 6); // average of temp_raw of that minute
  expect(after[1].avg_raw).toBeNull(); // raw rows gone: stays empty (no data in raw mode)
  expect(after[2].avg_raw).toBe(30);
  expect(db.prepare('SELECT COUNT(*) c FROM readings_raw').get().c).toBe(3);
  expect(runMigrations(db)).toEqual([]);
  fs.rmSync(tmp, { recursive: true, force: true });
});
