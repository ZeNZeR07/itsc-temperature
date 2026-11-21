import { computeCalibration } from './math.js';

export const MIN_POINTS = 5;
const WINDOW_MS = 60_000;

export function createCalibrationService({ db, devices, clock }) {
  const q = {
    insertSession: db.prepare('INSERT INTO calibration_sessions(sensor_id, started_by, started_at) VALUES (?, ?, ?)'),
    session: db.prepare('SELECT * FROM calibration_sessions WHERE id = ?'),
    sessionsBySensor: db.prepare('SELECT * FROM calibration_sessions WHERE sensor_id = ? ORDER BY id DESC LIMIT 100'),
    sessions: db.prepare('SELECT * FROM calibration_sessions ORDER BY id DESC LIMIT 100'),
    avgRaw: db.prepare('SELECT AVG(temp_raw) AS v, COUNT(*) AS n FROM readings_raw WHERE sensor_id = ? AND ts >= ? AND ts <= ?'),
    insertPoint: db.prepare('INSERT INTO calibration_points(session_id, at, reference_temp, sensor_temp) VALUES (?, ?, ?, ?)'),
    point: db.prepare('SELECT * FROM calibration_points WHERE id = ?'),
    points: db.prepare('SELECT * FROM calibration_points WHERE session_id = ? ORDER BY at, id'),
    openOf: db.prepare("SELECT * FROM calibration_sessions WHERE sensor_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1"),
    discardOpen: db.prepare("UPDATE calibration_sessions SET status = 'discarded', result_offset = NULL, result_error = NULL WHERE sensor_id = ? AND status = 'open'"),
    finish: db.prepare('UPDATE calibration_sessions SET status = ?, result_offset = ?, result_error = ? WHERE id = ?'),
  };

  function requireOpen(id) {
    const s = q.session.get(id);
    if (!s) throw new Error('not_found');
    if (s.status !== 'open') throw new Error('session_not_open');
    return s;
  }

  function getSession(id) {
    const s = q.session.get(id);
    if (!s) return null;
    const points = q.points.all(id);
    return { ...s, points, result: points.length ? computeCalibration(points) : null };
  }

  return {
    findOpenSession: (sensorId) => q.openOf.get(sensorId),

    startSession(sensorId, userId) {
      const sensor = devices.getSensor(sensorId);
      if (!sensor || sensor.deleted_at != null) throw new Error('not_found');
      // one open session per sensor: starting again goes back to the one already open instead of piling up another
      const open = q.openOf.get(sensorId);
      if (open) return open;
      const info = q.insertSession.run(sensorId, userId ?? null, clock.now());
      return q.session.get(Number(info.lastInsertRowid));
    },

    addPoint(sessionId, referenceTemp, at = clock.now()) {
      const s = requireOpen(sessionId);
      const r = q.avgRaw.get(s.sensor_id, at - WINDOW_MS, at + WINDOW_MS);
      if (!r.n) throw new Error('no_sensor_data');
      const info = q.insertPoint.run(sessionId, at, referenceTemp, r.v);
      return q.point.get(Number(info.lastInsertRowid));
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
      return sensorId === undefined ? q.sessions.all() : q.sessionsBySensor.all(sensorId);
    },
  };
}
