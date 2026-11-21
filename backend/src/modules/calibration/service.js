import { computeCalibration } from './math.js';

export const MIN_POINTS = 5;
export const MIN_GAP_MS = 5 * 60_000; // points must be at least this far apart
export const AVG_WINDOW_MS = 3 * 60_000; // a point stores the mean of the raw readings of the last 3 minutes ...
const FALLBACK_MS = 10 * 60_000; // ... or, when that window is empty, the latest raw reading if it is not older than this
export const STALE_EMPTY_MS = 24 * 3600_000; // an open session with no points this old is cleaned up automatically
export const REASON_STALE = 'auto: ว่างเกิน 24 ชม.';
export const REASON_DUPLICATE = 'auto: ซ้ำ — มีรอบใหม่กว่าที่ยังเปิดอยู่';

const round3 = (v) => Math.round(v * 1000) / 1000;

export function createCalibrationService({ db, devices, clock, audit }) {
  const SESSION_SEL = 'SELECT s.*, u.username AS started_by_username FROM calibration_sessions s LEFT JOIN users u ON u.id = s.started_by';
  const q = {
    insertSession: db.prepare('INSERT INTO calibration_sessions(sensor_id, started_by, started_at) VALUES (?, ?, ?)'),
    session: db.prepare('SELECT * FROM calibration_sessions WHERE id = ?'),
    startedAt: db.prepare('SELECT id, started_at FROM calibration_sessions'),
    sessionsBySensor: db.prepare(`${SESSION_SEL} WHERE s.sensor_id = ? ORDER BY s.started_at DESC, s.id DESC LIMIT 100`),
    sessions: db.prepare(`${SESSION_SEL} ORDER BY s.started_at DESC, s.id DESC LIMIT 100`),
    avgRaw: db.prepare('SELECT AVG(temp_raw) AS v, COUNT(*) AS n FROM readings_raw WHERE sensor_id = ? AND ts >= ? AND ts <= ?'),
    latestRaw: db.prepare('SELECT ts, temp_raw FROM readings_raw WHERE sensor_id = ? AND ts <= ? ORDER BY ts DESC LIMIT 1'),
    insertPoint: db.prepare('INSERT INTO calibration_points(session_id, at, reference_temp, sensor_temp) VALUES (?, ?, ?, ?)'),
    point: db.prepare('SELECT * FROM calibration_points WHERE id = ?'),
    points: db.prepare('SELECT * FROM calibration_points WHERE session_id = ? ORDER BY at, id'),
    nearestGap: db.prepare('SELECT MIN(ABS(at - ?)) AS gap FROM calibration_points WHERE session_id = ?'),
    lastPointAt: db.prepare('SELECT MAX(at) AS at FROM calibration_points WHERE session_id = ?'),
    openOf: db.prepare("SELECT * FROM calibration_sessions WHERE sensor_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1"),
    // open sessions (newest first) with their number of points, for the automatic clean-up
    openWithCount: db.prepare(`SELECT s.id, s.sensor_id, s.started_at, (SELECT COUNT(*) FROM calibration_points p WHERE p.session_id = s.id) AS n
      FROM calibration_sessions s WHERE s.status = 'open' ORDER BY s.id DESC`),
    discardOpen: db.prepare("UPDATE calibration_sessions SET status = 'discarded', result_offset = NULL, result_error = NULL WHERE sensor_id = ? AND status = 'open'"),
    discardOne: db.prepare("UPDATE calibration_sessions SET status = 'discarded', result_offset = NULL, result_error = NULL WHERE id = ? AND status = 'open'"),
    finish: db.prepare('UPDATE calibration_sessions SET status = ?, result_offset = ?, result_error = ? WHERE id = ?'),
    applyResetAudit: db.prepare(`SELECT a.id, a.at, a.action, a.detail, u.username FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.action IN ('calibration.apply', 'calibration.reset') ORDER BY a.id`),
  };

  // Automatic clean-up (no timers: it runs before every calibration read/start and once at server start).
  //  - an open session with ZERO points older than 24 h is discarded;
  //  - when a sensor has several open sessions, the newest open one stays and the older EMPTY ones are discarded.
  // A session with points is never discarded here. Each discard is written to the audit log (no user: done by the system).
  function cleanup(sensorId) {
    const now = clock.now();
    const seen = new Set(); // sensors whose newest open session was already met (rows come newest first)
    let discarded = 0;
    for (const s of q.openWithCount.all()) {
      const isNewest = !seen.has(s.sensor_id);
      seen.add(s.sensor_id);
      if (sensorId !== undefined && s.sensor_id !== sensorId) continue;
      if (s.n > 0) continue;
      const reason = !isNewest ? REASON_DUPLICATE : now - s.started_at > STALE_EMPTY_MS ? REASON_STALE : null;
      if (!reason) continue;
      if (!q.discardOne.run(s.id).changes) continue;
      discarded += 1;
      audit?.write({ userId: null, ip: null, action: 'calibration.discard', detail: { sessionId: s.id, sensorId: s.sensor_id, reason } });
    }
    return discarded;
  }

  function requireOpen(id) {
    let s = q.session.get(id);
    if (!s) throw new Error('not_found');
    cleanup(s.sensor_id);
    s = q.session.get(id);
    if (s.status !== 'open') throw new Error('session_not_open');
    return s;
  }

  function nextPointInMs(sessionId) {
    const last = q.lastPointAt.get(sessionId).at;
    return last == null ? 0 : Math.max(0, last + MIN_GAP_MS - clock.now());
  }

  function getSession(id) {
    let s = q.session.get(id);
    if (!s) return null;
    cleanup(s.sensor_id);
    s = q.session.get(id);
    const points = q.points.all(id);
    return { ...s, points, result: points.length ? computeCalibration(points) : null, nextPointInMs: s.status === 'open' ? nextPointInMs(id) : 0 };
  }

  // Which applied round was later undone by "คืนค่าเป็นข้อมูลดิบ", by whom and when (from the audit log): sessionId -> { at, by }.
  function resetsBySession() {
    const lastApplied = new Map(); // sensorId -> sessionId of the round currently in force
    const out = new Map();
    const startedAt = new Map(q.startedAt.all().map((r) => [r.id, r.started_at]));
    for (const r of q.applyResetAudit.all()) {
      let d = null;
      try { d = r.detail ? JSON.parse(r.detail) : null; } catch { /* unreadable detail: ignore the row */ }
      if (!d || d.sensorId == null) continue;
      if (r.action === 'calibration.apply') {
        // session ids are reused after the history is wiped: an apply older than the round with that id belongs to an older round
        if (startedAt.has(d.sessionId) && r.at >= startedAt.get(d.sessionId)) lastApplied.set(d.sensorId, d.sessionId);
        else lastApplied.delete(d.sensorId);
      } else if (lastApplied.has(d.sensorId)) {
        out.set(lastApplied.get(d.sensorId), { at: r.at, by: r.username ?? null });
        lastApplied.delete(d.sensorId);
      }
    }
    return out;
  }

  function describe(rows) {
    const resets = resetsBySession();
    return rows.map((s) => {
      const points = q.points.all(s.id);
      const errors = points.map((p) => p.sensor_temp - p.reference_temp);
      const reset = resets.get(s.id);
      return {
        ...s,
        point_count: points.length,
        span_ms: points.length > 1 ? points[points.length - 1].at - points[0].at : 0,
        error_swing: points.length > 1 ? round3((Math.max(...errors) - Math.min(...errors)) / 2) + 0 : null,
        reset_at: reset ? reset.at : null,
        reset_by_username: reset ? reset.by : null,
      };
    });
  }

  return {
    cleanup,

    findOpenSession(sensorId) {
      cleanup(sensorId);
      return q.openOf.get(sensorId);
    },

    startSession(sensorId, userId) {
      const sensor = devices.getSensor(sensorId);
      if (!sensor || sensor.deleted_at != null) throw new Error('not_found');
      cleanup(sensorId);
      // one open session per sensor: starting again goes back to the one already open instead of piling up another
      const open = q.openOf.get(sensorId);
      if (open) return open;
      const info = q.insertSession.run(sensorId, userId ?? null, clock.now());
      return q.session.get(Number(info.lastInsertRowid));
    },

    addPoint(sessionId, referenceTemp, at = clock.now()) {
      const s = requireOpen(sessionId);
      const gap = q.nearestGap.get(at, sessionId).gap;
      if (gap != null && gap < MIN_GAP_MS) {
        const err = new Error('too_soon');
        err.secondsLeft = Math.ceil((MIN_GAP_MS - gap) / 1000);
        throw err;
      }
      // the sensor's value = mean of its RAW readings over the last 3 minutes; with none in that window, its latest raw reading
      let sensorTemp;
      const w = q.avgRaw.get(s.sensor_id, at - AVG_WINDOW_MS, at);
      if (w.n) {
        sensorTemp = w.v;
      } else {
        const l = q.latestRaw.get(s.sensor_id, at);
        if (!l || at - l.ts > FALLBACK_MS) throw new Error('no_sensor_data');
        sensorTemp = l.temp_raw;
      }
      const info = q.insertPoint.run(sessionId, at, referenceTemp, sensorTemp);
      return q.point.get(Number(info.lastInsertRowid));
    },

    // What the sensor reads right now: mean raw over the last 3 minutes (what the next point would store) + its latest raw reading.
    live(sensorId) {
      const sensor = devices.getSensor(sensorId);
      if (!sensor || sensor.deleted_at != null) throw new Error('not_found');
      const now = clock.now();
      const w = q.avgRaw.get(sensorId, now - AVG_WINDOW_MS, now);
      const l = q.latestRaw.get(sensorId, now);
      return { avg: w.n ? round3(w.v) : null, n: w.n, latestTs: l?.ts ?? null, latestRaw: l?.temp_raw ?? null };
    },

    getSession,

    apply(sessionId, userId) { // eslint-disable-line no-unused-vars
      const s = requireOpen(sessionId);
      const result = computeCalibration(q.points.all(sessionId));
      if (result.n < MIN_POINTS) throw new Error('not_enough_points');
      const tx = db.transaction(() => {
        devices.setSensorOffset(s.sensor_id, result.suggestedOffset, clock.now());
        q.finish.run('applied', result.suggestedOffset, result.meanError, sessionId);
      });
      tx();
      return getSession(sessionId);
    },

    discard(sessionId) {
      requireOpen(sessionId);
      q.finish.run('discarded', null, null, sessionId);
      return getSession(sessionId);
    },

    // Back to the raw reading: offset 0, "not calibrated", open sessions closed as discarded. Applied sessions stay as history and
    // readings already stored are NOT recalculated (only new readings are affected).
    resetOffset(sensorId) {
      const sensor = devices.getSensor(sensorId);
      if (!sensor || sensor.deleted_at != null) throw new Error('not_found');
      return db.transaction(() => {
        const discardedSessions = q.discardOpen.run(sensorId).changes;
        devices.resetSensorOffset(sensorId);
        return { previousOffset: sensor.offset_c ?? 0, discardedSessions, sensor: devices.getSensor(sensorId) };
      })();
    },

    listSessions(sensorId) {
      cleanup(sensorId);
      return describe(sensorId === undefined ? q.sessions.all() : q.sessionsBySensor.all(sensorId));
    },
  };
}
