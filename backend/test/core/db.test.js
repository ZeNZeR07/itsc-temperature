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
  expect(p('sensor_offline')).toEqual({ after_s: 180 });
  expect(p('gateway_offline')).toEqual({ after_s: 180 });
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
