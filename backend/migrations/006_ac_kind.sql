-- 006_ac_kind: display-only AC kind. 'cassette' = ceiling-mounted (the default, all existing ACs);
-- 'wall' = wall-mounted split unit. facing_deg = direction the air blows into the room, in plan degrees
-- (0 = +x / right, 90 = +y / down the plan); mount_height_m = height above the floor. Both stay NULL for a cassette.
-- The AC estimate and the AC rules do not look at these columns.
ALTER TABLE ac_units ADD COLUMN kind TEXT NOT NULL DEFAULT 'cassette' CHECK(kind IN ('cassette', 'wall'));
ALTER TABLE ac_units ADD COLUMN facing_deg REAL;
ALTER TABLE ac_units ADD COLUMN mount_height_m REAL;
