import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../core/http.js';
import { sensorIdList, isRangeError } from '../readings/routes.js';
import { toCsv } from './csv.js';
import { buildSummaryPdf } from './pdf.js';
import { tempDirection } from '../../../../shared/incidentText.js';

const ms = z.coerce.number().int().nonnegative();
const csvQuery = z.object({
  roomId: z.coerce.number().int().positive().optional(),
  sensorIds: sensorIdList.optional(),
  from: ms,
  to: ms,
  bucket: z.enum(['auto', 'raw', '1m', '1h']).default('auto'),
  values: z.enum(['calibrated', 'raw']).default('calibrated'),
}).refine((q) => q.roomId !== undefined || q.sensorIds !== undefined, 'roomId or sensorIds is required');

// Thai headers for the people who open this in a spreadsheet: date (พ.ศ.) and time in their own columns, the centre named.
// The default (calibrated) headers stay as they were; the raw-values export says so in the three value headers.
const columnsFor = (raw) => [
  { key: 'date', header: 'วันที่' },
  { key: 'time', header: 'เวลา' },
  { key: 'roomName', header: 'ศูนย์' },
  { key: 'sensorName', header: 'เซนเซอร์' },
  { key: 'avg', header: raw ? 'เฉลี่ยค่าดิบ (°C)' : 'เฉลี่ย (°C)' },
  { key: 'min', header: raw ? 'ต่ำสุดค่าดิบ (°C)' : 'ต่ำสุด (°C)' },
  { key: 'max', header: raw ? 'สูงสุดค่าดิบ (°C)' : 'สูงสุด (°C)' },
];

const p2 = (n) => String(n).padStart(2, '0');
// Asia/Bangkok wall clock of an instant: date '2027-01-15' and time '14:59' ('14:59:59' for raw readings).
// The CSV date stays ISO in the Gregorian year on purpose: a spreadsheet reads it as a real date and shows it in the
// user's own locale (พ.ศ. on a Thai machine). A Buddhist year in ISO shape would be read as C.E. 2570.
function bangkokParts(ms, withSeconds) {
  const d = new Date(ms + 7 * 3600_000);
  const time = `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}${withSeconds ? `:${p2(d.getUTCSeconds())}` : ''}`;
  return { date: `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`, time };
}

// Bangkok calendar date of an instant in พ.ศ., for file names: '2569-11-11'.
function beDate(ms) {
  const d = new Date(ms + 7 * 3600_000);
  return `${d.getUTCFullYear() + 543}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
}

// Content-Disposition with an ASCII fallback (filename=) and the readable Thai name (filename*=UTF-8'').
// `title` is the Thai prefix, `part` the centre name; characters Windows forbids in file names are dropped.
function attachment({ asciiName, title, part, from, to, ext, rawValues = false }) {
  const clean = String(part ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const dates = `${beDate(from)}_${beDate(to)}`;
  const thai = `${[title, rawValues && 'ค่าดิบ', clean].filter(Boolean).join('-')}-${dates}.${ext}`;
  return `attachment; filename="${asciiName}-${dates}.${ext}"; filename*=UTF-8''${encodeURIComponent(thai)}`;
}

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
  // avg / min / max cover the whole period; the coverage and in-range figures count only the minutes the centre is open (readings.coverage)
  const qPer = db.prepare(`SELECT SUM(avg * samples) / SUM(samples) AS avg, MIN(min) AS min, MAX(max) AS max, COUNT(*) AS n
    FROM readings_1m WHERE sensor_id = @id AND ts_min >= @from AND ts_min <= @to`);
  const qDaily = db.prepare(`SELECT (ts_min + 25200000) / 86400000 AS day, SUM(avg * samples) / SUM(samples) AS avg, MIN(min) AS min, MAX(max) AS max
    FROM readings_1m WHERE sensor_id = @id AND ts_min >= @from AND ts_min <= @to GROUP BY day ORDER BY day`);
  // `@archived` = 1: the centre was deleted, so its (unassigned) sensors no longer point at it — match the centre
  // recorded in the incident detail when it opened.
  const qInc = db.prepare(`SELECT i.id, i.type, i.state, i.opened_at, i.closed_at, i.trigger_value, i.detail,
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
      const r = qPer.get({ id: s.id, from, to: end });
      if (s.deleted_at != null && !r.n) continue;
      const cov = end > from ? readings.coverage({ sensorId: s.id, hours: found.hours, from, to: end, lo: tempMin, hi: tempMax }) : { n: 0, ok: 0, expected: 0 };
      const label = s.deleted_at != null ? `${s.name} (ลบแล้ว)` : s.name;
      perSensor.push({ sensorId: s.id, name: label, avg: r.n ? round1(r.avg) : null, min: r.min, max: r.max, inRangePct: cov.n ? round1((cov.ok / cov.n) * 100) : null,
        coveragePct: cov.expected > 0 ? Math.min(100, round2((cov.n / cov.expected) * 100)) : 0, closed: cov.expected === 0 && end > from });
      for (const d of qDaily.all({ id: s.id, from, to: end })) daily.push({ date: fmtDay(d.day), sensorId: s.id, name: label, avg: round1(d.avg), min: d.min, max: d.max });
    }
    daily.sort((a, b) => a.date.localeCompare(b.date) || a.sensorId - b.sensorId);
    const incidents = qInc.all({ from, to, room: roomId, archived: archived ? 1 : 0 }).map((i) => {
      const detail = parseDetail(i.detail);
      // "อุณหภูมิเกินเกณฑ์" / "ต่ำกว่าเกณฑ์": older incidents are told apart by the value that opened them
      const direction = i.type === 'temp_out_of_range' ? tempDirection({ detail, trigger_value: i.trigger_value }, { min: tempMin, max: tempMax }) : null;
      return { ...i, detail: direction ? { ...(detail ?? {}), direction } : detail };
    });
    const buf = await buildSummaryPdf({ room, from, to, tempMin, tempMax, coverageMinPct: settings.get('coverage_min_pct'), perSensor, daily, incidents, generatedBy: req.user.username ?? String(req.user.id), timezone, now: clock.now() });
    audit.write({ userId: req.user.id, ip: req.ip ?? null, action: 'reports.export', detail: { kind: 'summary.pdf', roomId, from, to, sensors: perSensor.length, incidents: incidents.length } });
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', attachment({ asciiName: `summary-${roomId}`, title: 'สรุป', part: found.name, from, to, ext: 'pdf' }));
    res.send(buf);
  });

  router.get('/reports/readings.csv', requireAuth, requireRole('viewer', 'staff', 'admin'), validate({ query: csvQuery }), (req, res) => {
    const { roomId, from, to, bucket, values } = req.valid.query;
    const known = new Map(devices.listSensors({ includeDeleted: true }).map((s) => [s.id, s]));
    // a deleted centre exports the sensors it had when it was deleted (they are unassigned now)
    const members = roomId !== undefined && devices.getRoom(roomId)?.archived_at != null ? devices.archivedSensors(roomId) : null;
    const inRoom = (s) => (members ? members.has(s.id) : s.room_id === roomId);
    let sensorIds = req.valid.query.sensorIds ?? [...known.values()].filter((s) => roomId !== undefined && inRoom(s)).map((s) => s.id);
    sensorIds = sensorIds.filter((id) => known.has(id) && (roomId === undefined || inRoom(known.get(id))));
    let data;
    try {
      data = readings.history({ sensorIds, from, to, bucket, values });
    } catch (err) {
      if (isRangeError(err)) return res.status(400).json({ error: err.message });
      throw err;
    }
    // ...each only up to when it left the deleted centre
    const roomNameOf = (sensor) => {
      const room = devices.getRoom(sensor.room_id ?? roomId ?? -1);
      return room ? `${room.name}${room.archived_at != null ? ' (ลบแล้ว)' : ''}` : '';
    };
    const rows = data.series.flatMap((s) => s.points.filter((p) => !members || p.ts <= members.get(s.sensorId)).map((p) => ({
      ...bangkokParts(p.ts, data.bucket === 'raw'),
      roomName: roomNameOf(known.get(s.sensorId)),
      sensorName: known.get(s.sensorId).deleted_at != null ? `${known.get(s.sensorId).name} (ลบแล้ว)` : known.get(s.sensorId).name,
      avg: p.avg, min: p.min, max: p.max,
    })));
    audit.write({
      userId: req.user.id, ip: req.ip ?? null, action: 'reports.export',
      detail: { kind: 'readings.csv', roomId: roomId ?? null, sensorIds, from, to, bucket: data.bucket, values: data.values, rows: rows.length },
    });
    res.set('Content-Type', 'text/csv; charset=utf-8');
    const roomPart = roomId !== undefined ? devices.getRoom(roomId)?.name : sensorIds.length === 1 ? known.get(sensorIds[0]).name : 'หลายเซนเซอร์';
    res.set('Content-Disposition', attachment({ asciiName: 'history', title: 'ประวัติ', part: roomPart, from, to, ext: 'csv', rawValues: values === 'raw' }));
    res.send(toCsv(rows, columnsFor(values === 'raw')));
  });

  return router;
}
