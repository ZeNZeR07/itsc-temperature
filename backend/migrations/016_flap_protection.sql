-- t21-flap-protection: offline rules survive a flapping device.
--   grace_s            (gateway_offline) offline must last this long without a break before an incident opens
--   reopen_within_min  an incident that auto-resolved is re-opened (flap counter +1) when the same target drops again within this time
--   notify_window_min  at most one Telegram message per target per this time; the rest is merged into one summary
UPDATE alert_rules SET params = json_set(params, '$.grace_s', 120, '$.reopen_within_min', 10, '$.notify_window_min', 10)
  WHERE rule_key = 'gateway_offline';
UPDATE alert_rules SET params = json_set(params, '$.reopen_within_min', 10, '$.notify_window_min', 10)
  WHERE rule_key = 'sensor_offline';
