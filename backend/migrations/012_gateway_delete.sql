-- 012_gateway_delete: "ลบ gateway" replaces "เลิกใช้ / กลับมาใช้" (t17). There is no way back.
--  gateways.deleted_at = epoch ms when an admin deleted the gateway (NULL = live). The row stays only because history
--                        (sensor readings, incidents, audit) points at its id; it is hidden everywhere, its MQTT credentials
--                        and sensor links are gone, and its topic is renamed so the same topic can later show up as a NEW gateway.
-- Gateways that were "retired" (010) are treated as deleted the same way.
ALTER TABLE gateways RENAME COLUMN retired_at TO deleted_at;
DELETE FROM gateway_credentials WHERE gateway_id IN (SELECT id FROM gateways WHERE deleted_at IS NOT NULL);
DELETE FROM sensor_gateways WHERE gateway_id IN (SELECT id FROM gateways WHERE deleted_at IS NOT NULL);
UPDATE sensors SET gateway_id = NULL WHERE gateway_id IN (SELECT id FROM gateways WHERE deleted_at IS NOT NULL);
UPDATE gateways SET topic = topic || '~deleted~' || id WHERE deleted_at IS NOT NULL;
