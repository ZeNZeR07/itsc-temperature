// Throw-away history for the g9 chart-zoom checks (the e2e database is recreated on every run):
// 3 days of 1-minute values, 7 h of raw values, one closed incident that opened inside the range. Everything seeded carries the
// marker humidity 12.34 / incident type temp_out_of_range with trigger_value 28.44, so cleanup() removes exactly that.
const MIN = 60_000;
const HOUR = 60 * MIN;
export const MARK = 12.34;

export function seedHistory(db, now = Date.now()) {
  const sensors = db.prepare('SELECT id FROM sensors WHERE deleted_at IS NULL ORDER BY id').all().map((s) => s.id);
  const top = Math.floor(now / MIN) * MIN - 6 * MIN; // stay clear of the minute the live simulator is writing
  const m1 = db.prepare('INSERT OR IGNORE INTO readings_1m(ts_min, sensor_id, avg, min, max, avg_humidity, samples, avg_raw) VALUES (?, ?, ?, ?, ?, ?, 6, ?)');
  const raw = db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp, humidity, battery, rssi) VALUES (?, ?, ?, ?, ?, 88, -60)');
  const spikeFrom = top - 5 * HOUR;
  const spikeTo = spikeFrom + 40 * MIN;
  const wave = (t, k) => 24 + 1.2 * Math.sin(t / (3 * HOUR) + k) + (k === 2 && t >= spikeFrom && t <= spikeTo ? 4.5 : 0);
  db.transaction(() => {
    sensors.forEach((id, k) => {
      for (let t = top - 3 * 24 * HOUR; t <= top; t += MIN) {
        const v = Math.round(wave(t, k) * 100) / 100;
        m1.run(t, id, v, v - 0.1, v + 0.1, MARK, v - 0.5);
      }
      for (let t = top - 7 * HOUR; t <= top; t += 15_000) {
        const v = Math.round((wave(t, k) + 0.05 * Math.sin(t / 7000)) * 100) / 100;
        raw.run(t, id, v - 0.5, v, MARK);
      }
    });
  })();
  const ins = db.prepare("INSERT INTO incidents(type, target_kind, target_id, state, opened_at, closed_at, trigger_value) VALUES ('temp_out_of_range', 'sensor', ?, 'auto_resolved', ?, ?, 28.44)");
  const incidentId = Number(ins.run(sensors[2] ?? sensors[0], spikeFrom, spikeTo).lastInsertRowid);
  // an aircon incident with estimates around it (the incident page draws the "~" estimate chart from them)
  const ac = db.prepare('SELECT id FROM ac_units WHERE active = 1 ORDER BY id LIMIT 1').get();
  let acIncidentId = null;
  if (ac) {
    const est = db.prepare('INSERT OR REPLACE INTO ac_estimates_1m(ts_min, ac_id, est_temp, confidence) VALUES (?, ?, ?, 0.9)');
    db.transaction(() => {
      for (let t = spikeFrom - 2 * HOUR; t <= spikeTo; t += MIN) est.run(t, ac.id, Math.round((22 + 1.5 * Math.sin(t / (2 * HOUR)) + (t >= spikeFrom ? 2 : 0)) * 100) / 100);
    })();
    const insAc = db.prepare("INSERT INTO incidents(type, target_kind, target_id, state, opened_at, closed_at, trigger_value) VALUES ('ac_slow_cooldown', 'ac', ?, 'auto_resolved', ?, ?, 28.44)");
    acIncidentId = Number(insAc.run(ac.id, spikeFrom, spikeTo).lastInsertRowid);
  }
  return { sensors, top, spikeFrom, spikeTo, incidentId, acId: ac?.id ?? null, acIncidentId };
}

export function cleanupHistory(db) {
  db.prepare('DELETE FROM readings_1m WHERE avg_humidity = ?').run(MARK);
  db.prepare('DELETE FROM readings_raw WHERE humidity = ?').run(MARK);
  // the aircon estimates seeded for the g9 incident: all older than the live simulator's minute (it only writes "now")
  db.prepare('DELETE FROM ac_estimates_1m WHERE ts_min < ?').run(Date.now() - 3 * HOUR);
  db.prepare("DELETE FROM incident_events WHERE incident_id IN (SELECT id FROM incidents WHERE trigger_value = 28.44)").run();
  db.prepare('DELETE FROM incidents WHERE trigger_value = 28.44').run();
}
