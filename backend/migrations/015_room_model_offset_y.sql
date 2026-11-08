-- 015_room_model_offset_y (t19): vertical offset (metres) of the uploaded 3D model, so a model whose origin is not at its floor can be put on the floor.
ALTER TABLE rooms ADD COLUMN model3d_offset_y REAL NOT NULL DEFAULT 0;
