import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';

export const sensorIdList = z.string().regex(/^\d+(,\d+)*$/)
  .transform((s) => [...new Set(s.split(',').map(Number))])
  .refine((a) => a.length <= 20, 'too many sensors');
const ms = z.coerce.number().int().nonnegative();

export const historyQuery = z.object({
  sensorIds: sensorIdList,
  from: ms,
  to: ms,
  bucket: z.enum(['auto', 'raw', '1m', '1h']).default('auto'),
});

const roomQuery = z.object({ roomId: z.coerce.number().int().positive().optional() });

const RANGE_ERRORS = new Set(['invalid_range', 'range_too_large', 'range_too_large_for_raw']);
export const isRangeError = (err) => RANGE_ERRORS.has(err?.message);

export function createReadingsRoutes({ readings, requireAuth }) {
  const router = Router();

  router.get('/readings/latest', requireAuth, validate({ query: roomQuery }), (req, res) => {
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

  router.get('/dashboard/summary', requireAuth, validate({ query: roomQuery }), (req, res) => {
    res.json(readings.summary(req.valid.query));
  });

  return router;
}
