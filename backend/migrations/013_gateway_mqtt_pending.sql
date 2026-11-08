-- 013_gateway_mqtt_pending (t14): remote "เปลี่ยนรหัส MQTT". The new password is stored next to the current one and the broker accepts
-- BOTH until the gateway has reconnected; then the new one becomes the current one (so a gateway that never took the new password
-- is not locked out). Only salted hashes, like password_hash.
ALTER TABLE gateway_credentials ADD COLUMN pending_hash TEXT;
ALTER TABLE gateway_credentials ADD COLUMN pending_at INTEGER;
