-- 017_sensor_added_at: sensors.added_at = epoch ms when the sensor was ADDED to the system (admin adds it, a discovered one is
-- added, or a deleted one is added again). Every list orders by it (then id) so a re-added sensor goes to the end.
-- A sensor that is only heard by a gateway gets the time it was first heard (and a fresh one when it is added).
-- Backfill: the latest "add" event of the sensor in audit_log (create / restore); if it never had one, the first update
-- (a discovered sensor named / assigned by an admin); a sensor with no trail at all is placed right after the sensors before it
-- (by id), so the order everyone sees today does not change.
ALTER TABLE sensors ADD COLUMN added_at INTEGER;
-- old_history = 1 while a sensor that was deleted and heard again waits in "พบเซนเซอร์ใหม่": its old readings are still stored, so the
-- add form offers "ล้างประวัติเดิมของเซนเซอร์นี้". Cleared when the sensor is added or its history is wiped.
ALTER TABLE sensors ADD COLUMN old_history INTEGER NOT NULL DEFAULT 0 CHECK(old_history IN (0, 1));

UPDATE sensors SET added_at = COALESCE(
  (SELECT MAX(a.at) FROM audit_log a WHERE a.action IN ('devices.sensor.create', 'devices.sensor.restore')
     AND json_extract(a.detail, '$.id') = sensors.id),
  (SELECT MIN(a.at) FROM audit_log a WHERE a.action = 'devices.sensor.update'
     AND json_extract(a.detail, '$.id') = sensors.id));

-- no audit trail: carry the previous sensor's time forward (rows are visited in id order, ties are broken by id)
UPDATE sensors SET added_at = COALESCE(
  (SELECT MAX(p.added_at) FROM sensors p WHERE p.id < sensors.id AND p.added_at IS NOT NULL), 0)
  WHERE added_at IS NULL;
