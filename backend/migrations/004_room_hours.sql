-- 004_room_hours: per-weekday opening hours (replaces rooms.open_time/close_time/open_days, which stay but are no longer read).
-- weekday is ISO: 1=Mon .. 7=Sun. A weekday without a row means the centre is closed that day.
-- Times are local Asia/Bangkok wall-clock 'HH:MM'; windows never cross midnight (enforced at the API and here).
CREATE TABLE room_hours (
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  weekday INTEGER NOT NULL CHECK(weekday BETWEEN 1 AND 7),
  open_time TEXT NOT NULL,
  close_time TEXT NOT NULL,
  PRIMARY KEY(room_id, weekday),
  CHECK(open_time < close_time)
);

-- Copy every room's single open/close time onto each of its open days ('1,2,3,4,5' -> 5 rows).
INSERT INTO room_hours(room_id, weekday, open_time, close_time)
SELECT DISTINCT r.id, CAST(j.value AS INTEGER), r.open_time, r.close_time
FROM rooms r, json_each('[' || r.open_days || ']') j
WHERE r.open_days IS NOT NULL AND r.open_days <> ''
  AND r.open_time IS NOT NULL AND r.close_time IS NOT NULL AND r.open_time < r.close_time
  AND CAST(j.value AS INTEGER) BETWEEN 1 AND 7;
