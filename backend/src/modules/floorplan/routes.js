import { Router } from 'express';
import { z } from 'zod';
import multer from 'multer';
import { validate } from '../../core/http.js';
import { KINDS, createUploadStore } from './uploads.js';

const idParams = z.object({ id: z.coerce.number().int().positive() });

export function createFloorplanRoutes({ devices, audit, config, requireAuth, requireRole }) {
  const router = Router();
  const store = createUploadStore(config.dataDir ?? 'data');
  const admin = [requireAuth, requireRole('admin')];
  const log = (req, action, detail) => audit.write({ userId: req.user.id, ip: req.ip ?? null, action, detail });

  const roomOr404 = (req, res) => {
    const room = devices.getRoom(req.valid.params.id);
    if (!room) res.status(404).json({ error: 'not_found' });
    return room;
  };

  for (const [kind, spec] of Object.entries(KINDS)) {
    const parser = multer({ storage: multer.memoryStorage(), limits: { fileSize: spec.maxBytes, files: 1, fields: 0 } })
      .single('file');
    const parse = (req, res, next) => parser(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'file_too_large' });
      if (err instanceof multer.MulterError) return res.status(400).json({ error: 'invalid_file_type' });
      next(err);
    });

    router.post(`/rooms/:id/${kind}`, ...admin, validate({ params: idParams }), (req, res, next) => {
      if (!roomOr404(req, res)) return;
      parse(req, res, next);
    }, (req, res) => {
      const room = devices.getRoom(req.valid.params.id);
      const type = req.file ? spec.sniff(req.file.buffer) : null;
      if (!type) return res.status(400).json({ error: 'invalid_file_type' });
      const name = store.save(req.file.buffer, type.ext);
      const old = room[spec.column];
      const updated = devices.updateRoom(room.id, { [spec.column]: name });
      store.remove(old);
      log(req, `floorplan.${kind}.upload`, { roomId: room.id, bytes: req.file.size, type: type.mime });
      res.json({ room: updated });
    });

    router.get(`/rooms/:id/${kind}`, requireAuth, validate({ params: idParams }), (req, res) => {
      const room = roomOr404(req, res);
      if (!room) return;
      const name = room[spec.column];
      if (!store.exists(name)) return res.status(404).json({ error: 'not_found' });
      res.set('Content-Type', store.mimeOf(name));
      res.set('X-Content-Type-Options', 'nosniff');
      res.sendFile(store.pathOf(name), { headers: { 'Content-Type': store.mimeOf(name) } });
    });

    router.delete(`/rooms/:id/${kind}`, ...admin, validate({ params: idParams }), (req, res) => {
      const room = roomOr404(req, res);
      if (!room) return;
      store.remove(room[spec.column]);
      devices.updateRoom(room.id, { [spec.column]: null });
      log(req, `floorplan.${kind}.delete`, { roomId: room.id });
      res.status(204).end();
    });
  }

  return router;
}
