import { Router } from 'express';
import { z } from 'zod';
import multer from 'multer';
import { validate } from '../../core/http.js';
import { KINDS, createUploadStore } from './uploads.js';

const idParams = z.object({ id: z.coerce.number().int().positive() });

// A 3D model upload may carry its alignment as multipart text fields (same ranges as PATCH /api/rooms/:id), so the
// model and its placement are stored together or not at all.
const num = (schema) => z.preprocess((v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v), schema).optional();
const alignFields = z.strictObject({
  scale: num(z.number().positive().max(1000)),
  rotation_y: num(z.number().min(-360).max(360)),
  offset_x: num(z.number().min(-1000).max(1000)),
  offset_y: num(z.number().min(-1000).max(1000)),
  offset_z: num(z.number().min(-1000).max(1000)),
});
const ALIGN_COUNT = Object.keys(alignFields.shape).length;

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

  // plan files of an archived centre are frozen (reads still work)
  const liveRoomOr4xx = (req, res) => {
    const room = roomOr404(req, res);
    if (room && room.archived_at != null) {
      res.status(409).json({ error: 'room_archived' });
      return null;
    }
    return room;
  };

  for (const [kind, spec] of Object.entries(KINDS)) {
    const parser = multer({ storage: multer.memoryStorage(), limits: { fileSize: spec.maxBytes, files: 1, fields: kind === 'model3d' ? ALIGN_COUNT + 1 : 0 } })
      .single('file');
    const parse = (req, res, next) => parser(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'file_too_large' });
      if (err instanceof multer.MulterError) return res.status(400).json({ error: 'invalid_file_type' });
      next(err);
    });

    router.post(`/rooms/:id/${kind}`, ...admin, validate({ params: idParams }), (req, res, next) => {
      if (!liveRoomOr4xx(req, res)) return;
      parse(req, res, next);
    }, (req, res) => {
      const room = devices.getRoom(req.valid.params.id);
      const type = req.file ? spec.sniff(req.file.buffer) : null;
      if (!type) return res.status(400).json({ error: 'invalid_file_type' });
      let align = {};
      if (kind === 'model3d') {
        const parsed = alignFields.safeParse(req.body ?? {});
        if (!parsed.success) return res.status(400).json({ error: 'validation_error', issues: parsed.error.issues });
        align = Object.fromEntries(Object.entries(parsed.data).map(([k, v]) => [`model3d_${k}`, v]));
      }
      const name = store.save(req.file.buffer, type.ext);
      const old = room[spec.column];
      const updated = devices.updateRoom(room.id, { [spec.column]: name, ...align });
      store.remove(old);
      log(req, `floorplan.${kind}.upload`, { roomId: room.id, bytes: req.file.size, type: type.mime, ...(Object.keys(align).length && { align }) });
      res.json({ room: updated });
    });

    router.get(`/rooms/:id/${kind}`, requireAuth, validate({ params: idParams }), (req, res) => {
      const room = roomOr404(req, res);
      if (!room) return;
      const name = room[spec.column];
      if (!store.exists(name)) return res.status(404).json({ error: 'not_found' });
      res.set('Content-Type', store.mimeOf(name));
      res.set('X-Content-Type-Options', 'nosniff');
      // dotfiles: 'allow' — the data dir may live under a dot-folder (e.g. preview .pv/data); `send` would 404 it.
      // The name itself is a server-generated random file name, so this cannot expose other dotfiles.
      res.sendFile(store.pathOf(name), { dotfiles: 'allow', headers: { 'Content-Type': store.mimeOf(name) } }, (err) => {
        if (err && !res.headersSent) res.status(err.status === 404 ? 404 : 500).json({ error: err.status === 404 ? 'not_found' : 'internal_error' });
      });
    });

    router.delete(`/rooms/:id/${kind}`, ...admin, validate({ params: idParams }), (req, res) => {
      const room = liveRoomOr4xx(req, res);
      if (!room) return;
      store.remove(room[spec.column]);
      devices.updateRoom(room.id, { [spec.column]: null });
      log(req, `floorplan.${kind}.delete`, { roomId: room.id });
      res.status(204).end();
    });
  }

  return router;
}
