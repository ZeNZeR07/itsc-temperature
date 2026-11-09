-- 018_sensor_old_history: old_history = 1 while a sensor that was deleted and heard again waits in "พบเซนเซอร์ใหม่": its old
-- readings are still stored, so the add form offers "ล้างประวัติเดิมของเซนเซอร์นี้". Cleared when the sensor is added or its history
-- is wiped. Its own migration (not part of 017) because a DB that already ran an earlier 017 would never get the column.
ALTER TABLE sensors ADD COLUMN old_history INTEGER NOT NULL DEFAULT 0 CHECK(old_history IN (0, 1));
