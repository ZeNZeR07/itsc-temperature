-- 007_room_archive: soft delete of a centre. archived_at = epoch ms when an admin archived it (NULL = live).
-- Rows are never deleted: sensors keep their readings (they are unassigned instead), ACs / plan files / hours stay on the room.
ALTER TABLE rooms ADD COLUMN archived_at INTEGER;
