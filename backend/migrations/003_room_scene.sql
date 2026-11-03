-- Room 3D scene settings (Task 19)
ALTER TABLE rooms ADD COLUMN builtin_scene TEXT;
ALTER TABLE rooms ADD COLUMN model3d_scale REAL NOT NULL DEFAULT 1;
ALTER TABLE rooms ADD COLUMN model3d_rotation_y REAL NOT NULL DEFAULT 0;
ALTER TABLE rooms ADD COLUMN model3d_offset_x REAL NOT NULL DEFAULT 0;
ALTER TABLE rooms ADD COLUMN model3d_offset_z REAL NOT NULL DEFAULT 0;

UPDATE rooms SET builtin_scene = 'co_working' WHERE id = 1;
