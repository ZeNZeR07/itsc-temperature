import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';
import { sensorIdList, isRangeError } from '../readings/routes.js';
import { toCsv } from './csv.js';
import { buildSummaryPdf } from './pdf.js';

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

const DAY = 24 * 3600_000;
const MAX_PDF_RANGE_MS = 92 * DAY;
const pdfQuery = z.object({ roomId: z.coerce.number().int().positive(), from: ms, to: ms })
  .refine((q) => q.to > q.from, 'invalid_range')
  .refine((q) => q.to - q.from <= MAX_PDF_RANGE_MS, 'range_too_large');
// incidents.detail is JSON text: the title helper needs it parsed (a never-reported sensor reads "ยังไม่เคยส่งข้อมูล", not "หยุดส่งข้อมูล")
const parseDetail = (t) => { try { return t ? JSON.parse(t) : null; } catch { return null; } };
const round1 = (v) => Math.round(v * 10) / 10;
const round2 = (v) => Math.round(v * 100) / 100; // coverage keeps 2 decimals: 3 minutes of 7 days is 0.03%, not "0.0"

export function createReportsRoutes({ readings, devices, audit, requireAuth, requireRole, db, settings, clock = { now: () => Date.now() }, timezone = 'Asia/Bangkok' }) {
  const router = Router();
  // coverage = minutes with data / minutes of the period (to the minute): "in range" of 4% of the period is not a verdict
  const qPer = db.prepare(`SELECT SUM(avg * samples) / SUM(samples) AS avg, MIN(min) AS min, MAX(max) AS max,
    COUNT(*) AS n, SUM(CASE WHEN avg >= @lo AND avg <= @hi THEN 1 ELSE 0 END) AS ok
    FROM readings_1m WHERE sensor_id = @id AND ts_min >= @from AND ts_min <= @to`);
  const qDaily = db.prepare(`SELECT (ts_min + 25200000) / 86400000 AS day, SUM(avg * samples) / SUM(samples) AS avg, MIN(min) AS min, MAX(max) AS max
    FROM readings_1m WHERE sensor_id = @id AND ts_min >= @from AND ts_min <= @to GROUP BY day ORDER BY day`);
  // `@archived` = 1: the centre was deleted, so its (unassigned) sensors no longer point at it — match the centre
  // recorded in the incident detail when it opened.
  const qInc = db.prepare(`SELECT i.id, i.type, i.state, i.opened_at, i.closed_at, i.detail,
      COALESCE(CASE WHEN s.deleted_at IS NOT NULL THEN s.name || ' (ลบแล้ว)' ELSE s.name END, a.name) AS target
    FROM incidents i
    LEFT JOIN sensors s ON i.target_kind = 'sensor' AND s.id = i.target_id
    LEFT JOIN ac_units a ON i.target_kind IN ('ac','ac_zone') AND a.id = i.target_id
    WHERE i.opened_at >= @from AND i.opened_at <= @to AND (s.room_id = @room OR a.room_id = @room
      OR (@archived = 1 AND i.target_kind IN ('sensor','ac','ac_zone') AND json_valid(i.detail) AND json_extract(i.detail, '$.roomId') = @room))
    ORDER BY i.opened_at`);
  const fmtDay = (d) => new Date(d * 86400000).toISOString().slice(0, 10);

  router.get('/reports/summary.pdf', requireAuth, requireRole('viewer', 'staff', 'admin'), validate({ query: pdfQuery }), async (req, res) => {
    const { roomId, from, to } = req.valid.query;
    const found = devices.getRoom(roomId);
    if (!found) return res.status(404).json({ error: 'room_not_found' });
    // an archived (deleted) centre keeps its history reports, labelled as such
    const room = found.archived_at != null ? { ...found, name: `${found.name} (ลบแล้ว)` } : found;
    const tempMin = settings.get('temp_min');
    const tempMax = settings.get('temp_max');
    const archived = found.archived_at != null;
    // a deleted centre reports the sensors it had when it was deleted, each up to when it left (afterwards it may serve another centre)
    // deleted sensors keep their history in the report (named "(ลบแล้ว)"), but only when they have data in the range
    let sensors = devices.listSensors({ roomId, includeDeleted: true });
    let members = null;
    if (archived) {
      members = devices.archivedSensors(roomId);
      sensors = devices.listSensors({ includeDeleted: true }).filter((s) => members.has(s.id));
    }
    const perSensor = [];
    const daily = [];
    for (const s of sensors) {
      const end = members ? Math.min(to, members.get(s.id)) : to;
      const r = qPer.get({ id: s.id, from, to: end, lo: tempMin, hi: tempMax });
      if (s.deleted_at != null && !r.n) continue;
      const label = s.deleted_at != null ? `${s.name} (ลบแล้ว)` : s.name;
      perSensor.push({ sensorId: s.id, name: label, avg: r.n ? round1(r.avg) : null, min: r.min, max: r.max, inRangePct: r.n ? round1((r.ok / r.n) * 100) : null,
        coveragePct: end > from ? Math.min(100, round2((r.n / ((end - from) / 60_000)) * 100)) : 0 });
      for (const d of qDaily.all({ id: s.id, from, to: end })) daily.push({ date: fmtDay(d.day), sensorId: s.id, name: label, avg: round1(d.avg), min: d.min, max: d.max });
    }
    daily.sort((a, b) => a.date.localeCompare(b.date) || a.sensorId - b.sensorId);
    const incidents = qInc.all({ from, to, room: roomId, archived: archived ? 1 : 0 }).map((i) => ({ ...i, detail: parseDetail(i.detail) }));
    const buf = await buildSummaryPdf({ room, from, to, tempMin, tempMax, coverageMinPct: settings.get('coverage_min_pct'), perSensor, daily, incidents, generatedBy: req.user.username ?? String(req.user.id), timezone, now: clock.now() });
    audit.write({ userId: req.user.id, ip: req.ip ?? null, action: 'reports.export', detail: { kind: 'summary.pdf', roomId, from, to, sensors: perSensor.length, incidents: incidents.length } });
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `attachment; filename="summary-${roomId}-${from}-${to}.pdf"`);
    res.send(buf);
  });

  router.get('/reports/readings.csv', requireAuth, requireRole('viewer', 'staff', 'admin'), validate({ query: csvQuery }), (req, res) => {
    const { roomId, from, to, bucket } = req.valid.query;
    const known = new Map(devices.listSensors({ includeDeleted: true }).map((s) => [s.id, s]));
    // a deleted centre exports the sensors it had when it was deleted (they are unassigned now)
    const members = roomId !== undefined && devices.getRoom(roomId)?.archived_at != null ? devices.archivedSensors(roomId) : null;
    const inRoom = (s) => (members ? members.has(s.id) : s.room_id === roomId);
    let sensorIds = req.valid.query.sensorIds ?? [...known.values()].filter((s) => roomId !== undefined && inRoom(s)).map((s) => s.id);
    sensorIds = sensorIds.filter((id) => known.has(id) && (roomId === undefined || inRoom(known.get(id))));
    let data;
    try {
      data = readings.history({ sensorIds, from, to, bucket });
    } catch (err) {
      if (isRangeError(err)) return res.status(400).json({ error: err.message });
      throw err;
    }
    // ...each only up to when it left the deleted centre
    const rows = data.series.flatMap((s) => s.points.filter((p) => !members || p.ts <= members.get(s.sensorId)).map((p) => ({
      time: isoBangkok(p.ts), sensorId: s.sensorId, sensorName: known.get(s.sensorId).deleted_at != null ? `${known.get(s.sensorId).name} (ลบแล้ว)` : known.get(s.sensorId).name,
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
