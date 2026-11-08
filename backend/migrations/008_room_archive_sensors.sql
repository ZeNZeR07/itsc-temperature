-- 008_room_archive_sensors: which sensors belonged to a centre when it was archived (they are unassigned then,
-- so the history report of a deleted centre needs this list). Replaced on every archive of that centre.
CREATE TABLE room_archive_sensors (
  room_id   INTEGER NOT NULL REFERENCES rooms(id),
  sensor_id INTEGER NOT NULL REFERENCES sensors(id),
  PRIMARY KEY (room_id, sensor_id)
);
