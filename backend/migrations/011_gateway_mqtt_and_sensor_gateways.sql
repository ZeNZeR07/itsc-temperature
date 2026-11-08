-- 011_gateway_mqtt_and_sensor_gateways:
--  gateway_credentials = per-gateway MQTT password, stored only as a salted hash (never returned by any API). One row per gateway;
--                        generating a new password replaces it. The MQTT username is gateways.topic.
--  sensor_gateways     = which gateway(s) hear a sensor, with the last RSSI (a sensor heard by two gateways is stored once in
--                        readings_raw; this table keeps the per-gateway view for the sensor detail page).
CREATE TABLE gateway_credentials (
  gateway_id INTEGER PRIMARY KEY REFERENCES gateways(id) ON DELETE CASCADE,
  password_hash TEXT NOT NULL,
  set_at INTEGER NOT NULL
);
CREATE TABLE sensor_gateways (
  sensor_id INTEGER NOT NULL REFERENCES sensors(id) ON DELETE CASCADE,
  gateway_id INTEGER NOT NULL REFERENCES gateways(id) ON DELETE CASCADE,
  rssi INTEGER,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (sensor_id, gateway_id)
);
