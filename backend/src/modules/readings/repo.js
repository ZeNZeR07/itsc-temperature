const HOUR = 3600_000;
const DAY = 24 * HOUR;
const MINUTE = 60_000;
const WEEK = 7 * DAY;
const WEEK_FULL_COVERAGE_PCT = 95;
import { coverageMinPctOf, enoughCoverage } from '../../../../shared/coverage.js';

export const MAX_POINTS = 10_000;
export const MAX_RAW_RANGE_MS = DAY;
export const MAX_RANGE_MS = 400 * DAY;

export function createReadingsRepo({ db, settings, clock }) {
  const q = {
    sensors: db.prepare('SELECT * FROM sensors WHERE deleted_at IS NULL ORDER BY COALESCE(added_at, 0), id'),
    sensorsByRoom: db.prepare('SELECT * FROM sensors WHERE room_id = ? AND deleted_at IS NULL ORDER BY COALESCE(added_at, 0), id'),
    lastRaw: db.prepare('SELECT ts, temp, temp_raw, humidity, battery, rssi FROM readings_raw WHERE sensor_id = ? ORDER BY ts DESC LIMIT 1'),
    // raw rows are purged after 30 days: the 1-minute history / the gateway link still prove that the sensor has reported once
    everReported: db.prepare('SELECT EXISTS (SELECT 1 FROM readings_1m WHERE sensor_id = @id) OR EXISTS (SELECT 1 FROM sensor_gateways WHERE sensor_id = @id) AS yes'),
    rule: db.prepare('SELECT params FROM alert_rules WHERE rule_key = ?'),
    raw: db.prepare('SELECT ts, temp FROM readings_raw WHERE sensor_id = ? AND ts >= ? AND ts <= ? ORDER BY ts DESC LIMIT ?'),
    m1: db.prepare('SELECT ts_min AS ts, avg, min, max, samples FROM readings_1m WHERE sensor_id = ? AND ts_min >= ? AND ts_min <= ? ORDER BY ts_min DESC LIMIT ?'),
    h1: db.prepare(`SELECT (ts_min / ${HOUR}) * ${HOUR} AS ts, SUM(avg * samples) / SUM(samples) AS avg, MIN(min) AS min, MAX(max) AS max
      FROM readings_1m WHERE sensor_id = ? AND ts_min >= ? AND ts_min <= ?
      GROUP BY ts_min / ${HOUR} ORDER BY ts DESC LIMIT ?`),
    inRange24: db.prepare(`SELECT COUNT(*) AS n, SUM(CASE WHEN avg >= ? AND avg <= ? THEN 1 ELSE 0 END) AS ok
      FROM readings_1m WHERE sensor_id = ? AND ts_min >= ?`),
    openIncidents: db.prepare("SELECT COUNT(*) AS n FROM incidents WHERE state IN ('open','technician_requested')"),
    openIncidentsRoom: db.prepare(`SELECT COUNT(*) AS n FROM incidents i WHERE i.state IN ('open','technician_requested') AND (
      (i.target_kind = 'sensor' AND i.target_id IN (SELECT id FROM sensors WHERE room_id = @room))
      OR (i.target_kind IN ('ac','ac_zone') AND i.target_id IN (SELECT id FROM ac_units WHERE room_id = @room)))`),
    // same room attribution as the incidents list: sensor / ac / ac_zone targets belong to a room, gateways to none.
    weekIncidents: db.prepare(`SELECT COUNT(*) AS opened,
        COALESCE(SUM(CASE WHEN i.state IN ('open','technician_requested') THEN 1 ELSE 0 END), 0) AS still_open
      FROM incidents i WHERE i.opened_at >= @from AND i.opened_at <= @to AND (@room IS NULL OR (
        (i.target_kind = 'sensor' AND i.target_id IN (SELECT id FROM sensors WHERE room_id = @room))
        OR (i.target_kind IN ('ac','ac_zone') AND i.target_id IN (SELECT id FROM ac_units WHERE room_id = @room))))`),
    weekTopAc: db.prepare(`SELECT a.id AS acId, a.code AS code, a.name AS name, COUNT(*) AS count
      FROM incidents i JOIN ac_units a ON a.id = i.target_id
      WHERE i.target_kind IN ('ac','ac_zone') AND i.opened_at >= @from AND i.opened_at <= @to AND (@room IS NULL OR a.room_id = @room)
      GROUP BY a.id ORDER BY count DESC, a.code, a.id LIMIT 3`),
  };

  const round2 = (v) => Math.round(v * 100) / 100;

  function offlineAfterMs() {
    const row = q.rule.get('sensor_offline');
    const after = row ? JSON.parse(row.params).after_s : undefined;
    return (Number.isFinite(after) ? after : 180) * 1000;
  }

  function sensorsOf(roomId) {
    return roomId === undefined ? q.sensors.all() : q.sensorsByRoom.all(roomId);
  }

  // includeDisabled: the floor plan also shows switched-off sensors (grey "ปิดใช้") at their place, without any value —
  // their readings are ignored everywhere else (dashboard, summary, week keep excluding them).
  function latest({ roomId, includeDisabled = false } = {}) {
    const now = clock.now();
    const tMin = settings.get('temp_min');
    const tMax = settings.get('temp_max');
    const offlineMs = offlineAfterMs();
    const sensors = sensorsOf(roomId).filter((s) => includeDisabled || s.state !== 'disabled').map((s) => {
      if (s.state === 'disabled') {
        return {
          sensorId: s.id, name: s.name, roomId: s.room_id, state: s.state, x_m: s.x_m, y_m: s.y_m, addedAt: s.added_at ?? 0,
          ts: null, temp: null, tempRaw: null, humidity: null, battery: null, rssi: null, online: false, neverReported: false, inRange: null,
        };
      }
      const r = q.lastRaw.get(s.id);
      return {
        sensorId: s.id, name: s.name, roomId: s.room_id, state: s.state, x_m: s.x_m, y_m: s.y_m, addedAt: s.added_at ?? 0,
        ts: r?.ts ?? null, temp: r?.temp ?? null, tempRaw: r?.temp_raw ?? null, humidity: r?.humidity ?? null,
        battery: r?.battery ?? null, rssi: r?.rssi ?? null,
        online: r ? now - r.ts <= offlineMs : false,
        neverReported: !r && !q.everReported.get({ id: s.id }).yes, // no reading at all yet (just added / still being installed): shown "ยังไม่เคยส่งข้อมูล", not "ออฟไลน์"
        inRange: r ? r.temp >= tMin && r.temp <= tMax : null,
      };
    });
    return { sensors };
  }

  // Returns { bucket, series, truncated }. Throws Error(code) for invalid ranges.
  function history({ sensorIds, from, to, bucket = 'auto' }) {
    if (!(to > from)) throw new Error('invalid_range');
    const range = to - from;
    if (range > MAX_RANGE_MS) throw new Error('range_too_large');
    let b = bucket;
    if (b === 'auto') b = range <= 6 * HOUR ? 'raw' : range <= 7 * DAY ? '1m' : '1h';
    if (b === 'raw' && range > MAX_RAW_RANGE_MS) throw new Error('range_too_large_for_raw');
    const stmt = b === 'raw' ? q.raw : b === '1m' ? q.m1 : q.h1;
    let truncated = false;
    const series = sensorIds.map((sensorId) => {
      // newest first so the LIMIT drops the oldest points; one extra row detects truncation.
      const rows = stmt.all(sensorId, from, to, MAX_POINTS + 1);
      if (rows.length > MAX_POINTS) { rows.pop(); truncated = true; }
      rows.reverse();
      const points = b === 'raw'
        ? rows.map((r) => ({ ts: r.ts, avg: r.temp, min: r.temp, max: r.temp }))
        : rows.map((r) => ({ ts: r.ts, avg: round2(r.avg), min: r.min, max: r.max }));
      return { sensorId, points };
    });
    return { bucket: b, series, truncated };
  }

  function summary({ roomId } = {}) {
    const now = clock.now();
    const tMin = settings.get('temp_min');
    const tMax = settings.get('temp_max');
    const sensors = latest({ roomId }).sensors;
    const online = sensors.filter((s) => s.online);
    const avgTemp = online.length ? round2(online.reduce((a, s) => a + s.temp, 0) / online.length) : null;
    let n = 0;
    let ok = 0;
    for (const s of sensors) {
      const r = q.inRange24.get(tMin, tMax, s.sensorId, now - DAY);
      n += r.n;
      ok += r.ok ?? 0;
    }
    // share of the minutes we could have recorded (sensors x 24 h) that actually have data; decides whether the % may be shown big
    const expected = sensors.length * (DAY / MINUTE);
    const coveragePct24h = expected ? Math.min(100, round2((n / expected) * 100)) : 0;
    const coverageMinPct = coverageMinPctOf(settings.get('coverage_min_pct'));
    const stamps = sensors.map((s) => s.ts).filter((t) => t != null);
    const open = roomId === undefined ? q.openIncidents.get() : q.openIncidentsRoom.get({ room: roomId });
    return {
      avgTemp,
      onlineSensors: online.length,
      totalSensors: sensors.length,
      inRangePct24h: n ? round2((ok / n) * 100) : null,
      coveragePct24h,
      coverageMinPct,
      enoughData: n > 0 && enoughCoverage(coveragePct24h, coverageMinPct),
      openIncidents: open.n,
      lastUpdate: stamps.length ? Math.max(...stamps) : null,
      tempMin: tMin,
      tempMax: tMax,
    };
  }

  // Last 7 days of one centre: in-range share (from readings_1m), incidents opened and the noisiest AC units.
  // coveragePct = share of the minutes we could have recorded (sensors x 7 days) that actually have data;
  // below WEEK_FULL_COVERAGE_PCT the UI warns that the percentage is based on incomplete data.
  function week({ roomId } = {}) {
    const to = clock.now();
    const from = to - WEEK;
    const tMin = settings.get('temp_min');
    const tMax = settings.get('temp_max');
    const sensors = sensorsOf(roomId).filter((s) => s.state !== 'disabled');
    let n = 0;
    let ok = 0;
    for (const s of sensors) {
      const r = q.inRange24.get(tMin, tMax, s.id, from);
      n += r.n;
      ok += r.ok ?? 0;
    }
    const expected = sensors.length * (WEEK / MINUTE);
    const coveragePct = expected ? Math.min(100, round2((n / expected) * 100)) : 0;
    const room = roomId ?? null;
    const coverageMinPct = coverageMinPctOf(settings.get('coverage_min_pct'));
    const inc = q.weekIncidents.get({ from, to, room });
    return {
      from,
      to,
      inRangePct7d: n ? round2((ok / n) * 100) : null,
      coveragePct,
      incomplete: coveragePct < WEEK_FULL_COVERAGE_PCT,
      coverageMinPct,
      enoughData: n > 0 && enoughCoverage(coveragePct, coverageMinPct),
      incidentsOpened: inc.opened,
      incidentsStillOpen: inc.still_open,
      topAc: q.weekTopAc.all({ from, to, room }),
    };
  }

  // Raw rows of one sensor for the sensor detail page; bounded by time and LIMIT 2000 (newest first).
  const rawRowsStmt = db.prepare('SELECT ts, temp_raw, temp, humidity, battery, rssi FROM readings_raw WHERE sensor_id = ? AND ts >= ? ORDER BY ts DESC LIMIT 2001');
  const sensorExists = db.prepare('SELECT 1 FROM sensors WHERE id = ?');
  const RAW_LIMIT = 2000;
  function rawRows(sensorId, hours) {
    if (!sensorExists.get(sensorId)) return null;
    const rows = rawRowsStmt.all(sensorId, clock.now() - hours * 3600_000);
    return { rows: rows.slice(0, RAW_LIMIT), truncated: rows.length > RAW_LIMIT };
  }

  return { latest, history, summary, week, rawRows };
}
