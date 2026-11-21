-- g3-data (B4): keep the sensor's raw minute value next to the calibrated one for as long as readings_1m lives (365 days).
-- ADD ONLY: one new nullable column; nothing existing is changed. avg_raw = average of readings_raw.temp_raw of that minute.
-- Minutes whose raw rows are already purged (> 30 days) stay NULL = "no raw value" (shown as no data in raw mode).
ALTER TABLE readings_1m ADD COLUMN avg_raw REAL;

UPDATE readings_1m SET avg_raw = g.a
FROM (SELECT sensor_id AS sid, (ts / 60000) * 60000 AS m, AVG(temp_raw) AS a FROM readings_raw GROUP BY sensor_id, (ts / 60000) * 60000) g
WHERE g.sid = readings_1m.sensor_id AND g.m = readings_1m.ts_min;
