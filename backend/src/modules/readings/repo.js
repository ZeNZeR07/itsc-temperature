const HOUR = 3600_000;
const DAY = 24 * HOUR;
const MINUTE = 60_000;
const WEEK = 7 * DAY;
const WEEK_FULL_COVERAGE_PCT = 95;
import { coverageMinPctOf, enoughCoverage } from '../../../../shared/coverage.js';
import { isSimulatedMac } from '../../../../shared/simMac.js';
import { openWindows } from '../devices/hours.js';

export const MAX_POINTS = 10_000;
export const MAX_RAW_RANGE_MS = DAY;
export const MAX_RANGE_MS = 400 * DAY;

export function createReadingsRepo({ db, settings, clock, timezone = 'Asia/Bangkok' }) {
  const q = {
    sensors: db.prepare('SELECT * FROM sensors WHERE deleted_at IS NULL ORDER BY COALESCE(added_at, 0), id'),
    sensorsByRoom: db.prepare('SELECT * FROM sensors WHERE room_id = ? AND deleted_at IS NULL ORDER BY COALESCE(added_at, 0), id'),
    lastRaw: db.prepare('SELECT ts, temp, temp_raw, humidity, battery, rssi FROM readings_raw WHERE sensor_id = ? ORDER BY ts DESC LIMIT 1'),
    // raw rows are purged after 30 days: the 1-minute history / the gateway link still prove that the sensor has reported once
    everReported: db.prepare('SELECT EXISTS (SELECT 1 FROM readings_1m WHERE sensor_id = @id) OR EXISTS (SELECT 1 FROM sensor_gateways WHERE sensor_id = @id) AS yes'),
    rule: db.prepare('SELECT params FROM alert_rules WHERE rule_key = ?'),
    raw: db.prepare('SELECT ts, temp FROM readings_raw WHERE sensor_id = ? AND ts >= ? AND ts <= ? ORDER BY ts DESC LIMIT ?'),
    m1: db.prepare('SELECT ts_min AS ts, avg, min, max, samples FROM readings_1m WHERE sensor_id = ? AND ts_min >= ? AND ts_min <= ? ORDER BY ts_min DESC LIMIT ?'),
    // raw sensor values (values=raw): the raw table has temp_raw; 1-minute rows carry avg_raw (NULL = no raw value kept for that
    // minute, left out). min/max of a minute are only stored calibrated, so the raw ones are shifted by that minute's offset (avg - avg_raw).
    rawRaw: db.prepare('SELECT ts, temp_raw AS temp FROM readings_raw WHERE sensor_id = ? AND ts >= ? AND ts <= ? ORDER BY ts DESC LIMIT ?'),
    m1Raw: db.prepare(`SELECT ts_min AS ts, avg_raw AS avg, min - (avg - avg_raw) AS min, max - (avg - avg_raw) AS max, samples
      FROM readings_1m WHERE sensor_id = ? AND ts_min >= ? AND ts_min <= ? AND avg_raw IS NOT NULL ORDER BY ts_min DESC LIMIT ?`),
    h1Raw: db.prepare(`SELECT (ts_min / ${HOUR}) * ${HOUR} AS ts, SUM(avg_raw * samples) / SUM(samples) AS avg,
        MIN(min - (avg - avg_raw)) AS min, MAX(max - (avg - avg_raw)) AS max
      FROM readings_1m WHERE sensor_id = ? AND ts_min >= ? AND ts_min <= ? AND avg_raw IS NOT NULL
      GROUP BY ts_min / ${HOUR} ORDER BY ts DESC LIMIT ?`),
    h1: db.prepare(`SELECT (ts_min / ${HOUR}) * ${HOUR} AS ts, SUM(avg * samples) / SUM(samples) AS avg, MIN(min) AS min, MAX(max) AS max
      FROM readings_1m WHERE sensor_id = ? AND ts_min >= ? AND ts_min <= ?
      GROUP BY ts_min / ${HOUR} ORDER BY ts DESC LIMIT ?`),
    inRangeBetween: db.prepare(`SELECT COUNT(*) AS n, SUM(CASE WHEN avg >= @lo AND avg <= @hi THEN 1 ELSE 0 END) AS ok
      FROM readings_1m WHERE sensor_id = @id AND ts_min >= @from AND ts_min < @to`),
    hoursOf: db.prepare('SELECT weekday, open_time, close_time FROM room_hours WHERE room_id = ? ORDER BY weekday'),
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

  // Opening hours of a centre ([] = none set = 24 h). A sensor without a centre has none either.
  const hoursOfRoom = (roomId) => (roomId == null ? [] : q.hoursOf.all(roomId));

  // Coverage figures of one sensor over [from, to] counting ONLY the minutes the centre is open (the centre is closed at
  // night on purpose, so those minutes are neither expected nor counted): n = minutes with data, ok = of those in range,
  // expected = minutes the sensor could have reported. With no hours the whole period counts (24 h). `to` is inclusive.
  function coverage({ sensorId, hours, from, to, lo, hi }) {
    let n = 0;
    let ok = 0;
    let expected = 0;
    for (const w of openWindows(hours, from, to, timezone)) {
      const r = q.inRangeBetween.get({ id: sensorId, lo, hi, from: w.from, to: w.to === to ? to + 1 : w.to });
      n += r.n;
      ok += r.ok ?? 0;
      expected += (w.to - w.from) / MINUTE;
    }
    return { n, ok, expected };
  }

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
          sensorId: s.id, name: s.name, simulated: isSimulatedMac(s.mac), roomId: s.room_id, state: s.state, x_m: s.x_m, y_m: s.y_m, addedAt: s.added_at ?? 0,
          ts: null, temp: null, tempRaw: null, humidity: null, battery: null, rssi: null, online: false, neverReported: false, inRange: null,
        };
      }
      const r = q.lastRaw.get(s.id);
      return {
        sensorId: s.id, name: s.name, simulated: isSimulatedMac(s.mac), roomId: s.room_id, state: s.state, x_m: s.x_m, y_m: s.y_m, addedAt: s.added_at ?? 0,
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
  // values: 'calibrated' (default, the value after the sensor's offset) or 'raw' (what the sensor itself reported).
  function history({ sensorIds, from, to, bucket = 'auto', values = 'calibrated' }) {
    if (!(to > from)) throw new Error('invalid_range');
    const range = to - from;
    if (range > MAX_RANGE_MS) throw new Error('range_too_large');
    let b = bucket;
    if (b === 'auto') b = range <= 6 * HOUR ? 'raw' : range <= 7 * DAY ? '1m' : '1h';
    if (b === 'raw' && range > MAX_RAW_RANGE_MS) throw new Error('range_too_large_for_raw');
    const rawMode = values === 'raw';
    const stmt = b === 'raw' ? (rawMode ? q.rawRaw : q.raw) : b === '1m' ? (rawMode ? q.m1Raw : q.m1) : (rawMode ? q.h1Raw : q.h1);
    let truncated = false;
    const series = sensorIds.map((sensorId) => {
      // newest first so the LIMIT drops the oldest points; one extra row detects truncation.
      const rows = stmt.all(sensorId, from, to, MAX_POINTS + 1);
      if (rows.length > MAX_POINTS) { rows.pop(); truncated = true; }
      rows.reverse();
      const points = b === 'raw'
        ? rows.map((r) => ({ ts: r.ts, avg: r.temp, min: r.temp, max: r.temp }))
        : rows.map((r) => ({ ts: r.ts, avg: round2(r.avg), min: rawMode ? round2(r.min) : r.min, max: rawMode ? round2(r.max) : r.max })); // raw min/max are shifted by the offset: drop the float noise
      return { sensorId, points };
    });
    return { bucket: b, values: rawMode ? 'raw' : 'calibrated', series, truncated };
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
    let expected = 0;
    const hoursCache = new Map();
    for (const s of sensors) {
      if (!hoursCache.has(s.roomId)) hoursCache.set(s.roomId, hoursOfRoom(s.roomId));
      const r = coverage({ sensorId: s.sensorId, hours: hoursCache.get(s.roomId), from: now - DAY, to: now, lo: tMin, hi: tMax });
      n += r.n;
      ok += r.ok;
      expected += r.expected;
    }
    // share of the minutes we could have recorded (sensors x the hours the centre is open in the last 24 h) that actually
    // have data; decides whether the % may be shown big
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
      // the centre was closed for the whole 24 h (no open minute): the UI says so instead of "no data" / "not enough data"
      closedAllPeriod: sensors.length > 0 && expected === 0,
      openIncidents: open.n,
      lastUpdate: stamps.length ? Math.max(...stamps) : null,
      tempMin: tMin,
      tempMax: tMax,
    };
  }

  // Last 7 days of one centre: in-range share (from readings_1m), incidents opened and the noisiest AC units.
  // coveragePct = share of the minutes we could have recorded (sensors x the hours the centre is open in 7 days) that actually have data;
  // below WEEK_FULL_COVERAGE_PCT the UI warns that the percentage is based on incomplete data.
  function week({ roomId } = {}) {
    const to = clock.now();
    const from = to - WEEK;
    const tMin = settings.get('temp_min');
    const tMax = settings.get('temp_max');
    const sensors = sensorsOf(roomId).filter((s) => s.state !== 'disabled');
    let n = 0;
    let ok = 0;
    let expected = 0;
    const hoursCache = new Map();
    for (const s of sensors) {
      if (!hoursCache.has(s.room_id)) hoursCache.set(s.room_id, hoursOfRoom(s.room_id));
      const r = coverage({ sensorId: s.id, hours: hoursCache.get(s.room_id), from, to, lo: tMin, hi: tMax });
      n += r.n;
      ok += r.ok;
      expected += r.expected;
    }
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
      closedAllPeriod: sensors.length > 0 && expected === 0,
      incidentsOpened: inc.opened,
      incidentsStillOpen: inc.still_open,
      topAc: q.weekTopAc.all({ from, to, room }),
    };
  }

  // Raw rows of one sensor for the sensor detail page; bounded by time and LIMIT 2000 (newest first).
  const rawRowsStmt = db.prepare('SELECT ts, temp_raw, temp, humidity, battery, rssi FROM readings_raw WHERE sensor_id = ? AND ts >= ? ORDER BY ts DESC LIMIT 2001');
  const sensorExists = db.prepare('SELECT 1 FROM sensors WHERE id = ?');
  const RAW_LIMIT = 2000;
  // span = { from, to } asks for exactly that window (newest first, same cap) instead of "the last N hours"
  const rawSpanStmt = db.prepare('SELECT ts, temp_raw, temp, humidity, battery, rssi FROM readings_raw WHERE sensor_id = ? AND ts >= ? AND ts <= ? ORDER BY ts DESC LIMIT 2001');
  function rawRows(sensorId, hours, span) {
    if (!sensorExists.get(sensorId)) return null;
    const rows = span ? rawSpanStmt.all(sensorId, span.from, span.to) : rawRowsStmt.all(sensorId, clock.now() - hours * 3600_000);
    return { rows: rows.slice(0, RAW_LIMIT), truncated: rows.length > RAW_LIMIT };
  }

  return { latest, history, summary, week, rawRows, coverage };
}
