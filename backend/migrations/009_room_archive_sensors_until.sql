-- 009_room_archive_sensors_until: keep every archive's members (a later archive no longer wipes them) and when each
-- sensor left the centre, so a deleted centre's report covers each former sensor only up to that moment.
ALTER TABLE room_archive_sensors ADD COLUMN until_ts INTEGER;
