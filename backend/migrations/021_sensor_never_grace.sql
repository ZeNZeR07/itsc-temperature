-- g4-sensors: a sensor that has never sent a reading is still being installed. sensor_offline waits never_grace_min minutes
-- after sensors.added_at (017) before it opens an incident for such a sensor (after_s only applies to sensors that have reported).
UPDATE alert_rules SET params = json_set(params, '$.never_grace_min', 60) WHERE rule_key = 'sensor_offline';
