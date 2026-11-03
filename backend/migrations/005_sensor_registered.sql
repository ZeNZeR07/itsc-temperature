-- 005_sensor_registered: 1 = an admin added / named / assigned this sensor (listed on the sensor page even
-- without a centre); 0 = the gateway only heard the MAC (shown under "พบเซนเซอร์ใหม่จาก gateway").
ALTER TABLE sensors ADD COLUMN registered INTEGER NOT NULL DEFAULT 0 CHECK(registered IN (0, 1));
UPDATE sensors SET registered = 1 WHERE state <> 'unassigned' OR room_id IS NOT NULL;
