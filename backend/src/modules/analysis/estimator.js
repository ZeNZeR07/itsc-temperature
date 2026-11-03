import { idw, minDistance, confidence } from './idw.js';

export function createEstimator({ db, bus, devices, settings }) {
  const minuteRows = db.prepare(`SELECT s.id AS sensor_id, s.x_m, s.y_m, m.avg
    FROM sensors s JOIN readings_1m m ON m.sensor_id = s.id
    WHERE s.room_id = ? AND s.state = 'active' AND s.x_m IS NOT NULL AND s.y_m IS NOT NULL AND m.ts_min = ?`);
  const upsert = db.prepare('INSERT OR REPLACE INTO ac_estimates_1m(ts_min, ac_id, est_temp, confidence) VALUES (?, ?, ?, ?)');
  let unsub = null;

  // Points that actually have a value this minute are the "online" sensors of the room.
  function pointsFor(roomId, tsMin) {
    return minuteRows.all(roomId, tsMin).map((r) => ({ x: r.x_m, y: r.y_m, value: r.avg, sensorId: r.sensor_id }));
  }

  function estimateRoom(room, tsMin) {
    const points = pointsFor(room.id, tsMin);
    if (!points.length) return false; // no data: never write 0 °C, UI shows "ไม่มีข้อมูล"
    const power = settings?.get('idw_power') ?? 2;
    const write = db.transaction(() => {
      for (const ac of devices.listAcUnits(room.id)) {
        const target = { x: ac.x_m, y: ac.y_m };
        const est = idw(points, target, power);
        upsert.run(tsMin, ac.id, Math.round(est * 100) / 100, Math.round(confidence(minDistance(points, target)) * 1000) / 1000);
      }
    });
    write();
    return true;
  }

  function onMinute({ tsMin }) {
    for (const room of devices.listRooms()) {
      if (estimateRoom(room, tsMin)) bus.emit('estimates.updated', { roomId: room.id, tsMin });
    }
  }

  return {
    onMinute,
    start() { unsub = bus.on('minute.closed', onMinute); },
    stop() { unsub?.(); unsub = null; },
  };
}
