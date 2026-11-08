import { resolveAcKind, refitWallAc } from './acKind.js';
import { validateHours } from './hours.js';

const GATEWAY_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ROOM_COLS = ['name', 'site', 'width_m', 'depth_m', 'height_m', 'plan2d_path', 'model3d_path'];
// Legacy single open/close time (migration 004 moved it to room_hours); kept in the table, never read or returned.
const LEGACY_ROOM_COLS = ['open_time', 'close_time', 'open_days'];

function patchSql(table, allowed, patch) {
  const cols = Object.keys(patch).filter((k) => allowed.includes(k) && patch[k] !== undefined);
  return { cols, sql: `UPDATE ${table} SET ${cols.map((c) => `${c} = @${c}`).join(', ')} WHERE id = @id` };
}

export function createDevicesRepo(db, { clock }) {
  const q = {
    gwByTopic: db.prepare('SELECT * FROM gateways WHERE topic = ?'),
    // Any message from a gateway proves it is connected (Tasmota only publishes while online), so touching marks it online.
    gwInsert: db.prepare('INSERT INTO gateways(topic, name, online, last_seen) VALUES (?, ?, 1, ?)'),
    gwSeen: db.prepare('UPDATE gateways SET last_seen = ?, online = 1 WHERE id = ?'),
    gwOnline: db.prepare('UPDATE gateways SET online = ?, last_seen = ? WHERE topic = ?'),
    gwList: db.prepare('SELECT * FROM gateways WHERE retired_at IS NULL ORDER BY id'),
    gwListRetired: db.prepare('SELECT * FROM gateways WHERE retired_at IS NOT NULL ORDER BY retired_at DESC, id DESC'),
    gwById: db.prepare('SELECT * FROM gateways WHERE id = ?'),
    gwRename: db.prepare('UPDATE gateways SET name = ? WHERE id = ?'),
    gwRetire: db.prepare('UPDATE gateways SET retired_at = ? WHERE id = ?'),
    gwRevive: db.prepare('UPDATE gateways SET retired_at = NULL WHERE id = ?'),
    sensorByMac: db.prepare('SELECT * FROM sensors WHERE mac = ?'),
    sensorById: db.prepare('SELECT * FROM sensors WHERE id = ?'),
    sensorInsert: db.prepare("INSERT INTO sensors(mac, name, gateway_id, state) VALUES (?, ?, ?, 'unassigned')"),
    sensorCreate: db.prepare('INSERT INTO sensors(mac, name, room_id, state, registered) VALUES (?, ?, ?, ?, 1)'),
    // Re-adding a MAC that was deleted: same row (its history stays), fresh name / centre, no position yet.
    sensorRestore: db.prepare('UPDATE sensors SET name = ?, room_id = ?, x_m = NULL, y_m = NULL, state = ?, registered = 1, deleted_at = NULL WHERE id = ?'),
    sensorSoftDelete: db.prepare("UPDATE sensors SET deleted_at = ?, x_m = NULL, y_m = NULL, state = 'unassigned' WHERE id = ?"),
    sensorHardDelete: db.prepare('DELETE FROM sensors WHERE id = ?'),
    ruleStateDelete: db.prepare('DELETE FROM rule_state WHERE target_kind = ? AND target_id = ?'),
    sensorHasData: db.prepare(`SELECT (
        EXISTS (SELECT 1 FROM readings_raw WHERE sensor_id = @id)
        OR EXISTS (SELECT 1 FROM readings_1m WHERE sensor_id = @id)
        OR EXISTS (SELECT 1 FROM incidents WHERE target_kind = 'sensor' AND target_id = @id)
        OR EXISTS (SELECT 1 FROM calibration_sessions WHERE sensor_id = @id)
        OR EXISTS (SELECT 1 FROM room_archive_sensors WHERE sensor_id = @id)) AS has`),
    sensorGw: db.prepare('UPDATE sensors SET gateway_id = ? WHERE id = ?'),
    sensorOffset: db.prepare('UPDATE sensors SET offset_c = ?, calibrated_at = ? WHERE id = ?'),
    roomById: db.prepare('SELECT * FROM rooms WHERE id = ?'),
    roomList: db.prepare('SELECT * FROM rooms WHERE archived_at IS NULL ORDER BY id'),
    roomListArchived: db.prepare('SELECT * FROM rooms WHERE archived_at IS NOT NULL ORDER BY archived_at DESC, id DESC'),
    roomArchive: db.prepare('UPDATE rooms SET archived_at = ? WHERE id = ?'),
    roomRestore: db.prepare('UPDATE rooms SET archived_at = NULL WHERE id = ?'),
    roomSensorsUnassign: db.prepare(`UPDATE sensors SET room_id = NULL, x_m = NULL, y_m = NULL,
      state = CASE WHEN state = 'disabled' THEN 'disabled' ELSE 'unassigned' END WHERE room_id = ?`),
    roomSensorsOf: db.prepare('SELECT id FROM sensors WHERE room_id = ? ORDER BY id'),
    archivedSensorsAdd: db.prepare(`INSERT INTO room_archive_sensors(room_id, sensor_id, until_ts) VALUES (?, ?, ?)
      ON CONFLICT(room_id, sensor_id) DO UPDATE SET until_ts = excluded.until_ts`),
    archivedSensorsOf: db.prepare(`SELECT ras.sensor_id, COALESCE(ras.until_ts, r.archived_at) AS until_ts
      FROM room_archive_sensors ras JOIN rooms r ON r.id = ras.room_id WHERE ras.room_id = ? ORDER BY ras.sensor_id`),
    roomSensorCount: db.prepare('SELECT COUNT(*) AS n FROM sensors WHERE room_id = ? AND deleted_at IS NULL'),
    roomAcCount: db.prepare('SELECT COUNT(*) AS n FROM ac_units WHERE room_id = ? AND active = 1'),
    roomInsert: db.prepare(`INSERT INTO rooms(name, site, width_m, depth_m, height_m)
      VALUES (@name, @site, @width_m, @depth_m, @height_m)`),
    hoursOf: db.prepare('SELECT weekday, open_time, close_time FROM room_hours WHERE room_id = ? ORDER BY weekday'),
    hoursClear: db.prepare('DELETE FROM room_hours WHERE room_id = ?'),
    hoursInsert: db.prepare('INSERT INTO room_hours(room_id, weekday, open_time, close_time) VALUES (?, ?, ?, ?)'),
    acById: db.prepare('SELECT * FROM ac_units WHERE id = ?'),
    acList: db.prepare('SELECT * FROM ac_units WHERE room_id = ? AND active = 1 ORDER BY x_m, id'),
    acInsert: db.prepare(`INSERT INTO ac_units(room_id, code, name, x_m, y_m, kind, facing_deg, mount_height_m)
      VALUES (@roomId, @code, @name, @x_m, @y_m, @kind, @facing_deg, @mount_height_m)`),
    acDelete: db.prepare('UPDATE ac_units SET active = 0 WHERE id = ?'),
  };

  const getSensor = (id) => q.sensorById.get(id);
  const withHours = (row) => {
    if (!row) return row;
    const room = Object.fromEntries(Object.entries(row).filter(([k]) => !LEGACY_ROOM_COLS.includes(k)));
    room.hours = q.hoursOf.all(row.id);
    return room;
  };
  const getRoom = (id) => withHours(q.roomById.get(id));
  const writeHours = db.transaction((roomId, hours) => {
    const err = validateHours(hours);
    if (err) throw new Error(err);
    q.hoursClear.run(roomId);
    for (const h of hours) q.hoursInsert.run(roomId, h.weekday, h.open_time, h.close_time);
  });

  // A sensor can only be put into a live centre; an unknown id is room_not_found (callers), an archived one room_archived.
  function assertAssignable(roomId) {
    const room = q.roomById.get(roomId);
    if (room?.archived_at != null) throw new Error('room_archived');
  }

  function checkInRoom(roomId, x, y) {
    if (x == null || y == null) return;
    const room = getRoom(roomId);
    if (!room || x < 0 || y < 0 || x > room.width_m || y > room.depth_m) throw new Error('out_of_room');
  }

  return {
    // Any message from a gateway proves it is alive. A retired gateway that talks again is put back in use (`revived: true` on the
    // returned row, once) unless the caller passes revive:false (an LWT "Offline" must not bring it back; it is left untouched).
    touchGateway(topic, { revive = true } = {}) {
      if (typeof topic !== 'string' || !GATEWAY_RE.test(topic)) throw new Error('invalid_gateway');
      const now = clock.now();
      const gw = q.gwByTopic.get(topic);
      if (!gw) {
        q.gwInsert.run(topic, topic, now);
        return { ...q.gwByTopic.get(topic), revived: false };
      }
      if (gw.retired_at != null && !revive) return { ...gw, revived: false };
      q.gwSeen.run(now, gw.id);
      if (gw.retired_at != null) q.gwRevive.run(gw.id);
      return { ...q.gwByTopic.get(topic), revived: gw.retired_at != null };
    },
    setGatewayOnline(topic, online) {
      q.gwOnline.run(online ? 1 : 0, clock.now(), topic);
      return q.gwByTopic.get(topic);
    },
    // In-use gateways by default; { retired: true } lists the retired ones (newest first).
    listGateways: ({ retired = false } = {}) => (retired ? q.gwListRetired : q.gwList).all(),
    getGateway: (id) => q.gwById.get(id),
    renameGateway(id, name) {
      if (!q.gwById.get(id)) throw new Error('not_found');
      q.gwRename.run(name, id);
      return q.gwById.get(id);
    },
    retireGateway(id) {
      const gw = q.gwById.get(id);
      if (!gw) throw new Error('not_found');
      if (gw.retired_at != null) throw new Error('already_retired');
      q.gwRetire.run(clock.now(), id);
      return q.gwById.get(id);
    },
    restoreGateway(id) {
      const gw = q.gwById.get(id);
      if (!gw) throw new Error('not_found');
      if (gw.retired_at == null) throw new Error('not_retired');
      q.gwRevive.run(id);
      return q.gwById.get(id);
    },

    ensureSensor({ mac, gatewayId, label }) {
      const existing = q.sensorByMac.get(mac);
      if (existing) {
        if (existing.gateway_id !== gatewayId) q.sensorGw.run(gatewayId, existing.id);
        return getSensor(existing.id);
      }
      const info = q.sensorInsert.run(mac, label ?? mac, gatewayId);
      return getSensor(Number(info.lastInsertRowid));
    },
    getSensor,
    // Admin pre-registration (name + MAC, optional centre). Data with this MAC later lands on this row via ensureSensor.
    // A MAC that was deleted earlier is restored (same row and history) instead of failing with mac_taken.
    createSensor({ mac, name, roomId = null }) {
      const existing = q.sensorByMac.get(mac);
      if (existing && existing.deleted_at == null) throw new Error('mac_taken');
      if (roomId != null) assertAssignable(roomId);
      const state = roomId == null ? 'unassigned' : 'active';
      if (existing) {
        q.sensorRestore.run(name, roomId, state, existing.id);
        return getSensor(existing.id);
      }
      return getSensor(Number(q.sensorCreate.run(mac, name, roomId, state).lastInsertRowid));
    },
    // Hard delete when an admin added the sensor and it has no data at all (typed a wrong MAC); otherwise soft delete.
    // A MAC a gateway has heard (registered = 0, or gateway_id set) is always soft-deleted so it is never rediscovered.
    // Returns 'hard' | 'soft'. Closing incidents is the caller's job (devices/lifecycle.js).
    removeSensor(id) {
      const s = getSensor(id);
      if (!s || s.deleted_at != null) throw new Error('not_found');
      if (s.registered === 1 && s.gateway_id == null && !q.sensorHasData.get({ id }).has) {
        q.ruleStateDelete.run('sensor', id);
        q.sensorHardDelete.run(id);
        return 'hard';
      }
      q.sensorSoftDelete.run(clock.now(), id);
      return 'soft';
    },
    // Counters of a rule for a target that stopped being evaluated would otherwise resume from stale values.
    forgetRuleState: (kind, id) => q.ruleStateDelete.run(kind, id),
    getSensorByMac: (mac) => q.sensorByMac.get(mac),
    // Live sensors only; { includeDeleted: true } also returns the soft-deleted ones (history / reports).
    listSensors({ roomId, state, includeDeleted = false } = {}) {
      const where = [];
      const args = [];
      if (!includeDeleted) where.push('deleted_at IS NULL');
      if (roomId !== undefined) { where.push('room_id = ?'); args.push(roomId); }
      if (state !== undefined) { where.push('state = ?'); args.push(state); }
      const sql = `SELECT * FROM sensors${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY id`;
      return db.prepare(sql).all(...args);
    },
    updateSensor(id, patch) {
      const cur = getSensor(id);
      if (!cur || cur.deleted_at != null) throw new Error('not_found');
      const next = { ...cur };
      if (patch.name !== undefined) next.name = patch.name;
      if (patch.roomId !== undefined) {
        if (patch.roomId != null && patch.roomId !== cur.room_id) assertAssignable(patch.roomId);
        next.room_id = patch.roomId;
      }
      if (patch.x_m !== undefined) next.x_m = patch.x_m;
      if (patch.y_m !== undefined) next.y_m = patch.y_m;
      if (patch.state !== undefined) next.state = patch.state;
      if (next.state === 'active' && next.room_id == null) throw new Error('sensor_needs_room');
      if (next.room_id != null) checkInRoom(next.room_id, next.x_m, next.y_m);
      // any admin edit (name, centre, position, state) means the sensor is registered, not just heard
      db.prepare('UPDATE sensors SET name=?, room_id=?, x_m=?, y_m=?, state=?, registered=1 WHERE id=?')
        .run(next.name, next.room_id, next.x_m, next.y_m, next.state, id);
      return getSensor(id);
    },
    setSensorOffset(id, offsetC, at) {
      q.sensorOffset.run(offsetC, at, id);
    },

    // Live centres only by default; { archived: true } returns only the archived ones (newest archived first).
    listRooms: ({ archived = false } = {}) => (archived ? q.roomListArchived : q.roomList).all().map(withHours),
    // Returns archived rooms too (archived_at set) so history pages keep working by URL.
    getRoom,
    // Soft delete helpers — orchestrated (incidents, audit) by devices/archive.js.
    markRoomArchived(id, at) { q.roomArchive.run(at, id); return getRoom(id); },
    markRoomRestored(id) { q.roomRestore.run(id); return getRoom(id); },
    // Sensors leave the centre but keep readings + calibration; their position belonged to the plan, so it is cleared.
    // `at` = the archive time. Members of every archive are kept (a re-archive after a restore must not wipe them).
    unassignRoomSensors(id, at) {
      return db.transaction(() => {
        // remember the members first: after this the sensors have no centre, but the deleted centre's reports still need them
        for (const s of q.roomSensorsOf.all(id)) q.archivedSensorsAdd.run(id, s.id, at);
        return q.roomSensorsUnassign.run(id).changes;
      })();
    },
    // Sensors that were in the centre when it was archived: Map sensorId -> when it left (ms).
    archivedSensors: (id) => new Map(q.archivedSensorsOf.all(id).map((r) => [r.sensor_id, r.until_ts])),
    roomCounts: (id) => ({ sensors: q.roomSensorCount.get(id).n, acUnits: q.roomAcCount.get(id).n }),
    createRoom({ hours = [], ...r }) {
      return db.transaction(() => {
        const info = q.roomInsert.run({ site: null, ...r });
        const id = Number(info.lastInsertRowid);
        writeHours(id, hours);
        return getRoom(id);
      })();
    },
    // Replaces the whole weekly schedule in one transaction. Throws the validateHours code on bad input.
    setRoomHours(id, hours) {
      writeHours(id, hours);
      return getRoom(id);
    },
    updateRoom(id, patch) {
      const { cols, sql } = patchSql('rooms', [...ROOM_COLS, 'builtin_scene', 'model3d_scale', 'model3d_rotation_y',
        'model3d_offset_x', 'model3d_offset_z'], patch);
      return db.transaction(() => {
        const old = getRoom(id);
        if (cols.length) db.prepare(sql).run({ ...patch, id });
        const next = getRoom(id);
        // a smaller room must not strand wall ACs off their wall / above the ceiling (they could never be edited again)
        if (old && next && ['width_m', 'depth_m', 'height_m'].some((k) => old[k] !== next[k])) {
          for (const ac of q.acList.all(id)) {
            const fit = refitWallAc(old, next, ac);
            if (fit) db.prepare('UPDATE ac_units SET x_m=?, y_m=?, facing_deg=?, mount_height_m=? WHERE id=?').run(fit.x_m, fit.y_m, fit.facing_deg, fit.mount_height_m, ac.id);
          }
        }
        return next;
      })();
    },

    listAcUnits: (roomId) => q.acList.all(roomId),
    getAcUnit: (id) => q.acById.get(id),
    // kind 'wall' (display only): the AC must sit on a wall (<= 0.05 m); position is snapped onto it, facing defaults to
    // "into the room", height to 2.2 m. A cassette never keeps facing / height.
    createAcUnit({ roomId, code, name, x_m, y_m, kind = 'cassette', facing_deg = null, mount_height_m = null }) {
      checkInRoom(roomId, x_m, y_m);
      const k = resolveAcKind(getRoom(roomId), { kind, x_m, y_m, facing_deg, mount_height_m });
      return q.acById.get(Number(q.acInsert.run({ roomId, code, name: name ?? code, ...k }).lastInsertRowid));
    },
    updateAcUnit(id, patch) {
      const cur = q.acById.get(id);
      if (!cur) throw new Error('not_found');
      const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
      checkInRoom(cur.room_id, next.x_m, next.y_m);
      const moved = next.x_m !== cur.x_m || next.y_m !== cur.y_m || next.kind !== cur.kind;
      // facing follows the wall again when the AC became a wall AC or moved, unless the caller sets it
      const facing = patch.facing_deg !== undefined ? patch.facing_deg : moved ? null : cur.facing_deg;
      const k = resolveAcKind(getRoom(cur.room_id), { kind: next.kind, x_m: next.x_m, y_m: next.y_m, facing_deg: facing, mount_height_m: next.mount_height_m });
      db.prepare('UPDATE ac_units SET code=?, name=?, x_m=?, y_m=?, active=?, kind=?, facing_deg=?, mount_height_m=? WHERE id=?')
        .run(next.code, next.name, k.x_m, k.y_m, next.active, k.kind, k.facing_deg, k.mount_height_m, id);
      return q.acById.get(id);
    },
    deleteAcUnit(id) {
      q.acDelete.run(id);
    },
  };
}
