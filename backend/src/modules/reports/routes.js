import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';
import { sensorIdList, isRangeError } from '../readings/routes.js';
import { toCsv } from './csv.js';

const ms = z.coerce.number().int().nonnegative();
const csvQuery = z.object({
  roomId: z.coerce.number().int().positive().optional(),
  sensorIds: sensorIdList.optional(),
  from: ms,
  to: ms,
  bucket: z.enum(['auto', 'raw', '1m', '1h']).default('auto'),
}).refine((q) => q.roomId !== undefined || q.sensorIds !== undefined, 'roomId or sensorIds is required');

const COLUMNS = [
  { key: 'time', header: 'ts_iso' },
  { key: 'sensorId', header: 'sensor_id' },
  { key: 'sensorName', header: 'sensor_name' },
  { key: 'avg', header: 'avg' },
  { key: 'min', header: 'min' },
  { key: 'max', header: 'max' },
];

// ISO timestamp in business time (+07:00) so spreadsheets show local time.
const isoBangkok = (ms) => new Date(ms + 7 * 3600_000).toISOString().replace('Z', '+07:00');

export function createReportsRoutes({ readings, devices, audit, requireAuth, requireRole }) {
  const router = Router();

  router.get('/reports/readings.csv', requireAuth, requireRole('staff', 'admin'), validate({ query: csvQuery }), (req, res) => {
    const { roomId, from, to, bucket } = req.valid.query;
    const known = new Map(devices.listSensors().map((s) => [s.id, s]));
    let sensorIds = req.valid.query.sensorIds ?? devices.listSensors({ roomId }).map((s) => s.id);
    sensorIds = sensorIds.filter((id) => known.has(id) && (roomId === undefined || known.get(id).room_id === roomId));
    let data;
    try {
      data = readings.history({ sensorIds, from, to, bucket });
    } catch (err) {
      if (isRangeError(err)) return res.status(400).json({ error: err.message });
      throw err;
    }
    const rows = data.series.flatMap((s) => s.points.map((p) => ({
      time: isoBangkok(p.ts), sensorId: s.sensorId, sensorName: known.get(s.sensorId).name,
      avg: p.avg, min: p.min, max: p.max,
    })));
    audit.write({
      userId: req.user.id, ip: req.ip ?? null, action: 'reports.export',
      detail: { kind: 'readings.csv', roomId: roomId ?? null, sensorIds, from, to, bucket: data.bucket, rows: rows.length },
    });
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="readings-${from}-${to}.csv"`);
    res.send(toCsv(rows, COLUMNS));
  });

  return router;
}
