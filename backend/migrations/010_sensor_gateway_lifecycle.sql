-- 010_sensor_gateway_lifecycle:
--  sensors.deleted_at  = epoch ms when an admin deleted the sensor (NULL = live). A sensor that has any data
--                        (readings, incidents, calibration, archive membership) is soft-deleted: the row stays so history,
--                        reports and incidents keep its name; ingest ignores it and never rediscovers it.
--  gateways.retired_at = epoch ms when an admin retired the gateway (NULL = in use). Retired gateways are hidden from the
--                        system status and not evaluated for gateway_offline; data from one revives it automatically.
ALTER TABLE sensors ADD COLUMN deleted_at INTEGER;
ALTER TABLE gateways ADD COLUMN retired_at INTEGER;
