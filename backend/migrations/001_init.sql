-- 001_init: full schema per spec section 4 + seed data. All times are epoch milliseconds (INTEGER).

CREATE TABLE rooms (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  site TEXT,
  width_m REAL NOT NULL,
  depth_m REAL NOT NULL,
  height_m REAL NOT NULL,
  plan2d_path TEXT,
  model3d_path TEXT,
  open_time TEXT,
  close_time TEXT,
  open_days TEXT
);

CREATE TABLE ac_units (
  id INTEGER PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  code TEXT NOT NULL,
  name TEXT,
  x_m REAL NOT NULL,
  y_m REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE gateways (
  id INTEGER PRIMARY KEY,
  topic TEXT NOT NULL UNIQUE,
  name TEXT,
  online INTEGER NOT NULL DEFAULT 0,
  last_seen INTEGER
);

CREATE TABLE sensors (
  id INTEGER PRIMARY KEY,
  mac TEXT NOT NULL UNIQUE,
  name TEXT,
  room_id INTEGER REFERENCES rooms(id),
  x_m REAL,
  y_m REAL,
  gateway_id INTEGER REFERENCES gateways(id),
  offset_c REAL NOT NULL DEFAULT 0,
  calibrated_at INTEGER,
  state TEXT NOT NULL DEFAULT 'unassigned' CHECK(state IN ('unassigned','active','disabled'))
);

CREATE TABLE readings_raw (
  ts INTEGER NOT NULL,
  sensor_id INTEGER NOT NULL REFERENCES sensors(id),
  temp_raw REAL NOT NULL,
  temp REAL NOT NULL,
  humidity REAL,
  battery INTEGER,
  rssi INTEGER
);
CREATE INDEX idx_readings_raw_sensor_ts ON readings_raw(sensor_id, ts);
CREATE INDEX idx_readings_raw_ts ON readings_raw(ts);

CREATE TABLE readings_1m (
  ts_min INTEGER NOT NULL,
  sensor_id INTEGER NOT NULL REFERENCES sensors(id),
  avg REAL NOT NULL,
  min REAL NOT NULL,
  max REAL NOT NULL,
  avg_humidity REAL,
  samples INTEGER NOT NULL
);
CREATE UNIQUE INDEX uq_readings_1m_sensor_ts ON readings_1m(sensor_id, ts_min);
CREATE INDEX idx_readings_1m_ts ON readings_1m(ts_min);

CREATE TABLE ac_estimates_1m (
  ts_min INTEGER NOT NULL,
  ac_id INTEGER NOT NULL REFERENCES ac_units(id),
  est_temp REAL NOT NULL,
  confidence REAL NOT NULL CHECK(confidence >= 0 AND confidence <= 1)
);
CREATE UNIQUE INDEX uq_ac_estimates_ac_ts ON ac_estimates_1m(ac_id, ts_min);
CREATE INDEX idx_ac_estimates_ts ON ac_estimates_1m(ts_min);

CREATE TABLE alert_rules (
  rule_key TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  params TEXT NOT NULL,
  repeat_max INTEGER NOT NULL DEFAULT 0,
  repeat_interval_min INTEGER NOT NULL DEFAULT 30
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','staff','viewer')),
  active INTEGER NOT NULL DEFAULT 1,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER
);

CREATE TABLE incidents (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('open','technician_requested','auto_resolved','resolved')),
  opened_at INTEGER NOT NULL,
  closed_at INTEGER,
  trigger_value REAL,
  notify_count INTEGER NOT NULL DEFAULT 0,
  last_notified_at INTEGER
);
CREATE INDEX idx_incidents_target ON incidents(type, target_kind, target_id, state);

CREATE TABLE incident_events (
  id INTEGER PRIMARY KEY,
  incident_id INTEGER NOT NULL REFERENCES incidents(id),
  at INTEGER NOT NULL,
  actor_user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  note TEXT
);
CREATE INDEX idx_incident_events_incident ON incident_events(incident_id, at);

CREATE TABLE calibration_sessions (
  id INTEGER PRIMARY KEY,
  sensor_id INTEGER NOT NULL REFERENCES sensors(id),
  started_by INTEGER REFERENCES users(id),
  started_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','applied','discarded')),
  result_offset REAL,
  result_error REAL
);

CREATE TABLE calibration_points (
  id INTEGER PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES calibration_sessions(id),
  at INTEGER NOT NULL,
  reference_temp REAL NOT NULL,
  sensor_temp REAL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  user_id INTEGER,
  ip TEXT,
  action TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX idx_audit_log_at ON audit_log(at);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE notification_queue (
  id INTEGER PRIMARY KEY,
  incident_id INTEGER,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  attempts INTEGER DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  sent_at INTEGER
);
CREATE INDEX idx_notification_queue_due ON notification_queue(sent_at, next_attempt_at);

-- Seed: settings (JSON values)
INSERT INTO settings(key, value) VALUES
  ('temp_min', '18'),
  ('temp_max', '26'),
  ('snapshot_interval_s', '300'),
  ('snapshot_max_files', '2000'),
  ('telegram_chat_id', 'null');

-- Seed: first room (open hours are provisional, spec section 13 open question 2)
INSERT INTO rooms(id, name, site, width_m, depth_m, height_m, open_time, close_time, open_days)
VALUES (1, 'ITSC Corner Co-Working', 'TLIC ชั้น 1', 23.88, 6.31, 3.2, '08:00', '20:00', '1,2,3,4,5');

INSERT INTO ac_units(room_id, code, name, x_m, y_m) VALUES
  (1, 'AC-1', 'แอร์ 1', 2.985, 3.155),
  (1, 'AC-2', 'แอร์ 2', 8.955, 3.155),
  (1, 'AC-3', 'แอร์ 3', 14.925, 3.155),
  (1, 'AC-4', 'แอร์ 4', 20.895, 3.155);

-- Seed: alert rules (spec section 5.3)
INSERT INTO alert_rules(rule_key, enabled, params, repeat_max, repeat_interval_min) VALUES
  ('temp_out_of_range', 1, '{"consecutive_min":3}', 0, 30),
  ('sensor_offline', 1, '{"after_s":180}', 0, 30),
  ('gateway_offline', 1, '{"after_s":180}', 0, 30),
  ('low_battery', 1, '{"below_pct":20,"clear_pct":25}', 0, 30),
  ('ac_zone_hotter', 1, '{"delta_c":1.5,"duration_min":30,"clear_delta_c":1.0,"clear_min":10,"min_confidence":0.3}', 0, 30),
  ('ac_baseline_dev', 1, '{"delta_c":2.0,"duration_min":30,"baseline_days":7,"window_min":15,"min_days":3,"clear_delta_c":1.0,"clear_min":10,"min_confidence":0.3}', 0, 30),
  ('ac_slow_cooldown', 1, '{"after_open_min":60,"min_confidence":0.3}', 0, 30);
