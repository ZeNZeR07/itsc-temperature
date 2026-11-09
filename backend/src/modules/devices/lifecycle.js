// Sensor / AC / gateway lifecycle. Switching a device off, deleting it, moving a sensor out of its centre or deleting a
// gateway means the rules stop evaluating it, so its still-active incidents could never clear (and Telegram would keep
// repeating them). Every such change therefore closes those incidents through the normal incident close path (timeline
// event + incident.changed, no Telegram message) and forgets the device's rule counters.
// All writes here are admin actions; the routes audit them. Errors: not_found (+ repo codes).
const NOTE = 'ปิดอัตโนมัติ: ';

export function createDeviceLifecycle({ db, devices, incidents }) {
  const closeFor = (kind, id, userId, reason) => {
    const closed = incidents.closeForTarget(kind, id, userId, NOTE + reason);
    devices.forgetRuleState(kind, id);
    if (kind === 'ac') devices.forgetRuleState('ac_zone', id);
    return closed;
  };

  function sensorCloseReason(cur, next) {
    if (next.state === 'disabled') return 'ปิดใช้งานเซนเซอร์';
    if (next.room_id == null) return 'ย้ายเซนเซอร์ออกจากศูนย์';
    if (next.room_id !== cur.room_id) return 'ย้ายเซนเซอร์ไปศูนย์อื่น';
    if (next.state !== 'active') return 'เซนเซอร์ไม่ได้ใช้งาน';
    return null;
  }

  // Counts of what was deleted, or null when the sensor had no history at all.
  const wipeIfAny = (id) => {
    const counts = devices.wipeSensorHistory(id);
    return counts.hasHistory ? counts : null;
  };

  return {
    // Admin edit of a sensor (name / centre / position / state). Returns { sensor, closedIncidents: [ids], reason, wiped }.
    // patch.wipeHistory (only while a rediscovered sensor is being added again, i.e. not registered yet and old_history = 1) deletes its old readings, gateway
    // links and calibration first; `wiped` then holds the counts (null when nothing was wiped).
    updateSensor(id, { wipeHistory = false, ...patch }, userId) {
      return db.transaction(() => {
        const cur = devices.getSensor(id);
        if (!cur || cur.deleted_at != null) throw new Error('not_found');
        // same rule as GET /sensors/history-info: only a sensor that is being added AND has old history (a deleted one heard again)
        if (wipeHistory && (cur.registered === 1 || cur.old_history !== 1)) throw new Error('wipe_not_allowed');
        const wiped = wipeHistory ? wipeIfAny(id) : null;
        const sensor = devices.updateSensor(id, patch);
        const reason = sensorCloseReason(cur, sensor);
        const closedIncidents = reason ? closeFor('sensor', id, userId, reason) : [];
        return { sensor, closedIncidents, reason, wiped };
      })();
    },
    // Admin adds a sensor by MAC. A deleted MAC comes back as the same record (+ a new added_at). wipeHistory deletes its old
    // data first. Returns { sensor, restored, wiped }.
    createSensor({ mac, name, roomId = null, wipeHistory = false }) {
      return db.transaction(() => {
        const existing = devices.getSensorByMac(mac);
        const restored = Boolean(existing && existing.deleted_at != null);
        const wiped = wipeHistory && existing ? wipeIfAny(existing.id) : null;
        const sensor = devices.createSensor({ mac, name, roomId });
        return { sensor, restored, wiped };
      })();
    },
    // Hard delete (no data at all) or soft delete (row kept, deleted_at set). Returns { mode, closedIncidents }.
    deleteSensor(id, userId) {
      return db.transaction(() => {
        const cur = devices.getSensor(id);
        if (!cur || cur.deleted_at != null) throw new Error('not_found');
        const closedIncidents = closeFor('sensor', id, userId, 'ลบเซนเซอร์');
        const mode = devices.removeSensor(id);
        return { mode, closedIncidents, sensor: cur };
      })();
    },
    // AC: only "switched off" (patch active = 0) closes incidents; other edits do not.
    updateAc(id, patch, userId) {
      return db.transaction(() => {
        const acUnit = devices.updateAcUnit(id, patch);
        const closedIncidents = acUnit.active === 0 ? closeFor('ac', id, userId, 'ปิดใช้งานแอร์') : [];
        return { acUnit, closedIncidents };
      })();
    },
    deleteAc(id, userId) {
      return db.transaction(() => {
        devices.deleteAcUnit(id);
        return { closedIncidents: closeFor('ac', id, userId, 'ลบแอร์') };
      })();
    },
    renameGateway: (id, name) => devices.renameGateway(id, name),
    // "ลบ gateway": credentials revoked, sensors unlinked, hidden everywhere, its open incident closed. No way back.
    deleteGateway(id, userId) {
      return db.transaction(() => {
        const { gateway, unlinkedSensors } = devices.deleteGateway(id);
        return { gateway, unlinkedSensors, closedIncidents: closeFor('gateway', id, userId, 'ลบ gateway') };
      })();
    },
  };
}
