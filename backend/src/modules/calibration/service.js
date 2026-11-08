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
    startSession(sensorId, userId) {
      const sensor = devices.getSensor(sensorId);
      if (!sensor || sensor.deleted_at != null) throw new Error('not_found');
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

    listSessions(sensorId) {
      return sensorId === undefined ? q.sessions.all() : q.sessionsBySensor.all(sensorId);
    },
  };
}
