import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';
import { MAX_RAW_RANGE_MS } from './repo.js';

export const sensorIdList = z.string().regex(/^\d+(,\d+)*$/)
  .transform((s) => [...new Set(s.split(',').map(Number))])
  .refine((a) => a.length <= 20, 'too many sensors');
const ms = z.coerce.number().int().nonnegative();

export const historyQuery = z.object({
  sensorIds: sensorIdList,
  from: ms,
  to: ms,
  bucket: z.enum(['auto', 'raw', '1m', '1h']).default('auto'),
  values: z.enum(['calibrated', 'raw']).default('calibrated'), // calibrated = after the offset (default), raw = as the sensor reported
});

// hours = the last N hours; from + to (epoch ms, at most 24 h apart) = exactly that span (the zoomed chart on the sensor page)
export const rawQuery = z.object({
  hours: z.enum(['1', '6', '24']).default('1').transform(Number),
  from: ms.optional(),
  to: ms.optional(),
}).refine((q) => (q.from === undefined) === (q.to === undefined), 'from and to go together')
  .refine((q) => q.from === undefined || (q.to > q.from && q.to - q.from <= MAX_RAW_RANGE_MS), 'span must be positive and at most 24 hours');

const roomQuery = z.object({ roomId: z.coerce.number().int().positive().optional() });
const latestQuery = roomQuery.extend({ includeDisabled: z.enum(['0', '1']).optional().transform((v) => v === '1') });

const RANGE_ERRORS = new Set(['invalid_range', 'range_too_large', 'range_too_large_for_raw']);
export const isRangeError = (err) => RANGE_ERRORS.has(err?.message);

export function createReadingsRoutes({ readings, requireAuth, requireRole }) {
  const router = Router();

  router.get('/readings/latest', requireAuth, validate({ query: latestQuery }), (req, res) => {
    res.json(readings.latest(req.valid.query));
  });

  router.get('/readings/history', requireAuth, validate({ query: historyQuery }), (req, res) => {
    try {
      res.json(readings.history(req.valid.query));
    } catch (err) {
      if (isRangeError(err)) return res.status(400).json({ error: err.message });
      throw err;
    }
  });

  const rawParams = z.object({ id: z.coerce.number().int().positive() });
  router.get('/sensors/:id/raw', requireAuth, requireRole('staff', 'admin'), validate({ params: rawParams, query: rawQuery }), (req, res) => {
    const { hours, from, to } = req.valid.query;
    const out = readings.rawRows(req.valid.params.id, hours, from === undefined ? undefined : { from, to });
    if (out === null) return res.status(404).json({ error: 'not_found' });
    res.json(from === undefined ? { hours, ...out } : { from, to, ...out });
  });

  router.get('/dashboard/summary', requireAuth, validate({ query: roomQuery }), (req, res) => {
    res.json(readings.summary(req.valid.query));
  });

  router.get('/dashboard/week', requireAuth, validate({ query: roomQuery }), (req, res) => {
    res.json(readings.week(req.valid.query));
  });

  return router;
}
