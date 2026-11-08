const INCIDENT_NOTE = 'ศูนย์ถูกลบ';

// Soft delete ("ลบศูนย์") of a centre and its restore. Nothing is ever DELETEd: the room row, its ACs, plan files, hours,
// readings and incidents all stay; sensors are only unassigned. Throws not_found / already_archived / not_archived.
export function createRoomArchive({ db, devices, incidents, clock }) {
  function need(id) {
    const room = devices.getRoom(id);
    if (!room) throw new Error('not_found');
    return room;
  }

  return {
    // Numbers for the confirm dialog.
    preview(id) {
      need(id);
      return { ...devices.roomCounts(id), openIncidents: incidents.countActiveForRoom(id) };
    },
    // Returns { room, closedIncidents, unassignedSensors } (the route audits the counts).
    archive(id, userId) {
      return db.transaction(() => {
        if (need(id).archived_at != null) throw new Error('already_archived');
        // incidents first: which room an incident belongs to is derived from its sensor, which is unassigned below
        const closed = incidents.closeForRoom(id, userId, INCIDENT_NOTE);
        const at = clock.now();
        const sensors = devices.unassignRoomSensors(id, at);
        const room = devices.markRoomArchived(id, at);
        return { room, closedIncidents: closed.length, unassignedSensors: sensors };
      })();
    },
    // Sensors are not re-attached: the admin assigns them again.
    restore(id) {
      if (need(id).archived_at == null) throw new Error('not_archived');
      return devices.markRoomRestored(id);
    },
  };
}
