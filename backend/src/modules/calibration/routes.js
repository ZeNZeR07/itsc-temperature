import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';
import { historyQuery, isRangeError } from '../readings/routes.js';

const id = z.coerce.number().int().positive();
const idParams = z.object({ id });
const startBody = z.strictObject({ sensorId: id });
const listQuery = z.object({ sensorId: id.optional() });
const pointBody = z.strictObject({
  referenceTemp: z.number().min(-10).max(60), // the time of a point is always the server's clock: the client cannot back-date points
});
const compareQuery = historyQuery.omit({ bucket: true });

const fmtLeft = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
const CONFLICT = new Set(['session_not_open']);
const BAD = new Set(['not_enough_points']);

export function createCalibrationRoutes({ calibration, readings, audit, requireAuth, requireRole }) {
  const router = Router();
  // staff may read sessions/compare (read-only sensor page); every write stays admin-only
  router.use(requireAuth, requireRole('staff', 'admin'));
  const adminOnly = requireRole('admin');
  const log = (req, action, detail) => audit.write({ userId: req.user.id, ip: req.ip ?? null, action, detail });

  const guard = (fn) => (req, res, next) => {
    try {
      fn(req, res, next);
    } catch (err) {
      if (err.message === 'not_found') return res.status(404).json({ error: 'not_found' });
      if (CONFLICT.has(err.message)) return res.status(409).json({ error: err.message });
      if (err.message === 'too_soon') {
        return res.status(409).json({ error: 'too_soon', secondsLeft: err.secondsLeft, message: `บันทึกจุดถัดไปได้ในอีก ${fmtLeft(err.secondsLeft)} (แต่ละจุดต้องห่างกันอย่างน้อย 5 นาที)` });
      }
      if (BAD.has(err.message)) return res.status(400).json({ error: err.message });
      if (err.message === 'no_sensor_data') return res.status(422).json({ error: err.message });
      next(err);
    }
  };

  router.post('/sessions', adminOnly, validate({ body: startBody }), guard((req, res) => {
    const existing = calibration.findOpenSession(req.valid.body.sensorId);
    const session = calibration.startSession(req.valid.body.sensorId, req.user.id);
    if (existing) return res.json({ session: calibration.getSession(session.id), reused: true }); // already open: nothing new started, nothing new to audit
    log(req, 'calibration.start', { sessionId: session.id, sensorId: session.sensor_id });
    res.status(201).json({ session: calibration.getSession(session.id) });
  }));

  // Back to raw (offset 0). Needs no body; the old offset goes to the audit log.
  router.post('/sensors/:id/reset', adminOnly, validate({ params: idParams, body: z.strictObject({}) }), guard((req, res) => {
    const r = calibration.resetOffset(req.valid.params.id);
    log(req, 'calibration.reset', { sensorId: r.sensor.id, previousOffset: r.previousOffset, discardedSessions: r.discardedSessions });
    res.json(r);
  }));

  // What the sensor reads now: 3-minute mean of the raw readings (what the next point would store) + latest raw reading.
  router.get('/sensors/:id/live', validate({ params: idParams }), guard((req, res) => {
    res.json(calibration.live(req.valid.params.id));
  }));

  router.get('/sessions', validate({ query: listQuery }), (req, res) => {
    res.json({ sessions: calibration.listSessions(req.valid.query.sensorId) });
  });

  router.get('/sessions/:id', validate({ params: idParams }), (req, res) => {
    const session = calibration.getSession(req.valid.params.id);
    if (!session) return res.status(404).json({ error: 'not_found' });
    res.json({ session });
  });

  router.post('/sessions/:id/points', adminOnly, validate({ params: idParams, body: pointBody }), guard((req, res) => {
    const point = calibration.addPoint(req.valid.params.id, req.valid.body.referenceTemp);
    const sessionId = req.valid.params.id;
    log(req, 'calibration.point', { sessionId, sensorId: calibration.getSession(sessionId).sensor_id, pointId: point.id });
    res.status(201).json({ point, session: calibration.getSession(req.valid.params.id) });
  }));

  router.post('/sessions/:id/apply', adminOnly, validate({ params: idParams }), guard((req, res) => {
    const session = calibration.apply(req.valid.params.id, req.user.id);
    log(req, 'calibration.apply', { sessionId: session.id, sensorId: session.sensor_id, offset: session.result_offset });
    res.json({ session });
  }));

  router.post('/sessions/:id/discard', adminOnly, validate({ params: idParams }), guard((req, res) => {
    const session = calibration.discard(req.valid.params.id);
    log(req, 'calibration.discard', { sessionId: session.id, sensorId: session.sensor_id });
    res.json({ session });
  }));

  // Raw series of several sensors side by side (<= 24 h, enforced by the readings repo).
  router.get('/compare', validate({ query: compareQuery }), (req, res) => {
    try {
      res.json(readings.history({ ...req.valid.query, bucket: 'raw' }));
    } catch (err) {
      if (isRangeError(err)) return res.status(400).json({ error: err.message });
      throw err;
    }
  });

  return router;
}
