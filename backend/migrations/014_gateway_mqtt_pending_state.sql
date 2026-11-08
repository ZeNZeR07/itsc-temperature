-- 014_gateway_mqtt_pending_state (t14 review): the state of a remote MQTT password change lives in the database, not in memory.
--   pending_exported_at: export-mqtt (Mosquitto) wrote the pending password as the only one -> a gateway that is Online afterwards uses it.
--   promoted_at: the pending password became the current one (by the broker at login or by the backend); the backend audits it once.
ALTER TABLE gateway_credentials ADD COLUMN pending_exported_at INTEGER;
ALTER TABLE gateway_credentials ADD COLUMN promoted_at INTEGER;
