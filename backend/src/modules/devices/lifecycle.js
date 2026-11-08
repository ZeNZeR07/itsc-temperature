// Sensor / AC / gateway lifecycle. Switching a device off, deleting it, moving a sensor out of its centre or retiring a
// gateway means the rules stop evaluating it, so its still-active incidents could never clear (and Telegram would keep
// repeating them). Every such change therefore closes those incidents through the normal incident close path (timeline
// event + incident.changed, no Telegram message) and forgets the device's rule counters.
// All writes here are admin actions; the routes audit them. Errors: not_found, already_retired, not_retired (+ repo codes).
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

  return {
    // Admin edit of a sensor (name / centre / position / state). Returns { sensor, closedIncidents: [ids], reason }.
    updateSensor(id, patch, userId) {
      return db.transaction(() => {
        const cur = devices.getSensor(id);
        const sensor = devices.updateSensor(id, patch);
        const reason = sensorCloseReason(cur, sensor);
        const closedIncidents = reason ? closeFor('sensor', id, userId, reason) : [];
        return { sensor, closedIncidents, reason };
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
    // Retired gateways disappear from the system status and from gateway_offline; their open incident is closed.
    retireGateway(id, userId) {
      return db.transaction(() => {
        const gateway = devices.retireGateway(id);
        return { gateway, closedIncidents: closeFor('gateway', id, userId, 'เลิกใช้ gateway') };
      })();
    },
    restoreGateway: (id) => devices.restoreGateway(id),
  };
}
