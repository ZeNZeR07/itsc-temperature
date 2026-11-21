import { resolveAcKind, refitWallAc } from './acKind.js';
import { validateHours } from './hours.js';
import { hashMqttPassword } from '../gatewayauth/password.js';

const GATEWAY_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ROOM_COLS = ['name', 'site', 'width_m', 'depth_m', 'height_m', 'plan2d_path', 'model3d_path'];
// Legacy single open/close time (migration 004 moved it to room_hours); kept in the table, never read or returned.
// A sensor heard by several gateways belongs (sensors.gateway_id) to the one with the best RSSI among those that heard it in the
// last HEARD_WINDOW_MS; it only changes hands when another gateway is clearly better (RSSI jitters by a few dB per packet).
const HEARD_WINDOW_MS = 10 * 60_000;
const SWITCH_MARGIN_DB = 6;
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
    gwList: db.prepare('SELECT * FROM gateways WHERE deleted_at IS NULL ORDER BY id'),
    // a deleted gateway is never returned (rename / password / delete on it are not_found)
    gwById: db.prepare('SELECT * FROM gateways WHERE id = ? AND deleted_at IS NULL'),
    gwCreate: db.prepare('INSERT INTO gateways(topic, name, online, last_seen) VALUES (?, ?, 0, NULL)'),
    credGet: db.prepare('SELECT password_hash, set_at, pending_at FROM gateway_credentials WHERE gateway_id = ?'),
    credHashByTopic: db.prepare('SELECT c.password_hash AS hash, c.pending_hash AS pending FROM gateway_credentials c JOIN gateways g ON g.id = c.gateway_id WHERE g.topic = ?'),
    credSet: db.prepare(`INSERT INTO gateway_credentials(gateway_id, password_hash, set_at) VALUES (?, ?, ?)
      ON CONFLICT(gateway_id) DO UPDATE SET password_hash = excluded.password_hash, set_at = excluded.set_at, pending_hash = NULL, pending_at = NULL, pending_exported_at = NULL, promoted_at = NULL`),
    credSetPending: db.prepare('UPDATE gateway_credentials SET pending_hash = ?, pending_at = ?, pending_exported_at = NULL WHERE gateway_id = ?'),
    credClearPending: db.prepare('UPDATE gateway_credentials SET pending_hash = NULL, pending_at = NULL, pending_exported_at = NULL WHERE gateway_id = ? AND pending_hash IS NOT NULL'),
    credPromote: db.prepare(`UPDATE gateway_credentials SET password_hash = pending_hash, set_at = ?, promoted_at = ?, pending_hash = NULL, pending_at = NULL, pending_exported_at = NULL
      WHERE gateway_id = ? AND pending_hash IS NOT NULL`),
    credPromoteExported: db.prepare(`UPDATE gateway_credentials SET password_hash = pending_hash, set_at = ?, promoted_at = ?, pending_hash = NULL, pending_at = NULL, pending_exported_at = NULL
      WHERE gateway_id = ? AND pending_hash IS NOT NULL AND pending_exported_at IS NOT NULL`),
    credMarkExported: db.prepare('UPDATE gateway_credentials SET pending_exported_at = ? WHERE pending_hash IS NOT NULL AND pending_exported_at IS NULL'),
    credPromotedGet: db.prepare('SELECT promoted_at FROM gateway_credentials WHERE gateway_id = ?'),
    credPromotedClear: db.prepare('UPDATE gateway_credentials SET promoted_at = NULL WHERE gateway_id = ? AND promoted_at IS NOT NULL'),
    credList: db.prepare(`SELECT g.id, g.topic, COALESCE(c.pending_hash, c.password_hash) AS hash, c.set_at FROM gateways g
      LEFT JOIN gateway_credentials c ON c.gateway_id = g.id WHERE g.deleted_at IS NULL ORDER BY g.id`),
    heardUpsert: db.prepare(`INSERT INTO sensor_gateways(sensor_id, gateway_id, rssi, last_seen) VALUES (?, ?, ?, ?)
      ON CONFLICT(sensor_id, gateway_id) DO UPDATE SET rssi = excluded.rssi, last_seen = excluded.last_seen`),
    heardRecent: db.prepare('SELECT gateway_id, rssi, last_seen FROM sensor_gateways WHERE sensor_id = ? AND last_seen >= ?'),
    heardList: db.prepare(`SELECT sg.gateway_id AS gatewayId, g.topic, g.name, sg.rssi, sg.last_seen AS lastSeen
      FROM sensor_gateways sg JOIN gateways g ON g.id = sg.gateway_id WHERE sg.sensor_id = ? ORDER BY sg.last_seen DESC, sg.gateway_id`),
    heardByGateway: db.prepare(`SELECT s.id, s.mac, s.name, s.state, sg.rssi, sg.last_seen AS lastSeen FROM sensor_gateways sg
      JOIN sensors s ON s.id = sg.sensor_id WHERE sg.gateway_id = ? AND sg.last_seen >= ? AND s.deleted_at IS NULL ORDER BY sg.last_seen DESC, s.id`),
    gwRename: db.prepare('UPDATE gateways SET name = ? WHERE id = ?'),
    gwDelete: db.prepare("UPDATE gateways SET deleted_at = ?, online = 0, topic = topic || '~deleted~' || id WHERE id = ?"),
    gwDeleteCred: db.prepare('DELETE FROM gateway_credentials WHERE gateway_id = ?'),
    gwDeleteHeard: db.prepare('DELETE FROM sensor_gateways WHERE gateway_id = ?'),
    gwUnlinkSensors: db.prepare('UPDATE sensors SET gateway_id = NULL WHERE gateway_id = ?'),
    sensorByMac: db.prepare('SELECT * FROM sensors WHERE mac = ?'),
    sensorById: db.prepare('SELECT * FROM sensors WHERE id = ?'),
    sensorInsert: db.prepare("INSERT INTO sensors(mac, name, gateway_id, state, added_at) VALUES (?, ?, ?, 'unassigned', ?)"),
    sensorCreate: db.prepare('INSERT INTO sensors(mac, name, room_id, state, registered, added_at) VALUES (?, ?, ?, ?, 1, ?)'),
    // Re-adding a MAC that was deleted: same row (its history stays unless the admin wipes it), fresh name / centre, no position
    // yet, and a NEW added_at so it is listed last.
    sensorRestore: db.prepare('UPDATE sensors SET name = ?, room_id = ?, x_m = NULL, y_m = NULL, state = ?, registered = 1, deleted_at = NULL, added_at = ?, old_history = 0 WHERE id = ?'),
    // A deleted sensor that a gateway hears again goes back to the "discovered" state, exactly like a first discovery.
    sensorRediscover: db.prepare(`UPDATE sensors SET deleted_at = NULL, registered = 0, room_id = NULL, x_m = NULL, y_m = NULL, state = 'unassigned',
      name = ?, gateway_id = ?, added_at = ?, old_history = 1 WHERE id = ?`),
    sensorRegister: db.prepare('UPDATE sensors SET added_at = ?, old_history = 0 WHERE id = ?'),
    // History of one sensor (what a wipe would delete)
    histRaw: db.prepare('SELECT COUNT(*) AS n, MIN(ts) AS from_ts, MAX(ts) AS to_ts FROM readings_raw WHERE sensor_id = ?'),
    hist1m: db.prepare('SELECT COUNT(*) AS n, MIN(ts_min) AS from_ts, MAX(ts_min) AS to_ts FROM readings_1m WHERE sensor_id = ?'),
    histGw: db.prepare('SELECT COUNT(*) AS n FROM sensor_gateways WHERE sensor_id = ?'),
    histCal: db.prepare('SELECT COUNT(*) AS n FROM calibration_sessions WHERE sensor_id = ?'),
    wipeRaw: db.prepare('DELETE FROM readings_raw WHERE sensor_id = ?'),
    wipe1m: db.prepare('DELETE FROM readings_1m WHERE sensor_id = ?'),
    wipeGw: db.prepare('DELETE FROM sensor_gateways WHERE sensor_id = ?'),
    wipeCalPoints: db.prepare('DELETE FROM calibration_points WHERE session_id IN (SELECT id FROM calibration_sessions WHERE sensor_id = ?)'),
    wipeCal: db.prepare('DELETE FROM calibration_sessions WHERE sensor_id = ?'),
    wipeOffset: db.prepare('UPDATE sensors SET offset_c = 0, calibrated_at = NULL, old_history = 0 WHERE id = ?'),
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
    sensorOffsetReset: db.prepare('UPDATE sensors SET offset_c = 0, calibrated_at = NULL WHERE id = ?'),
    sensorOffset: db.prepare('UPDATE sensors SET offset_c = ?, calibrated_at = ? WHERE id = ?'),
    roomById: db.prepare('SELECT * FROM rooms WHERE id = ?'),
    roomList: db.prepare('SELECT * FROM rooms WHERE archived_at IS NULL ORDER BY id'),
    roomArchive: db.prepare('UPDATE rooms SET archived_at = ? WHERE id = ?'),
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

  const repo = {
    // Admin adds a gateway before it is installed (so its MQTT password exists before it first connects). Not online, never seen.
    createGateway({ topic, name }) {
      if (typeof topic !== 'string' || !GATEWAY_RE.test(topic)) throw new Error('invalid_gateway');
      if (q.gwByTopic.get(topic)) throw new Error('gateway_exists');
      q.gwCreate.run(topic, name?.trim() || topic);
      return q.gwByTopic.get(topic);
    },
    // MQTT password of a gateway: only the salted hash is stored (gateway_credentials), and no gateway row ever carries it.
    setGatewayMqttPassword(id, password) {
      if (!q.gwById.get(id)) throw new Error('not_found');
      const setAt = clock.now();
      q.credSet.run(id, hashMqttPassword(password), setAt);
      return { setAt };
    },
    getGatewayMqttInfo(id) {
      const c = q.credGet.get(id);
      return { hasPassword: Boolean(c), setAt: c?.set_at ?? null };
    },
    getGatewayMqttPendingAt: (id) => q.credGet.get(id)?.pending_at ?? null,
    getMqttHashByTopic: (topic) => q.credHashByTopic.get(topic)?.hash ?? null,
    // Current hash + the pending one while a remote password change has not been confirmed yet (the broker accepts both).
    getMqttHashesByTopic(topic) {
      const r = q.credHashByTopic.get(topic);
      return r ? [r.hash, r.pending].filter(Boolean) : [];
    },
    // Remote "เปลี่ยนรหัส MQTT": the new password waits next to the current one until the gateway has reconnected with it.
    setGatewayMqttPending(id, password) {
      if (!q.gwById.get(id)) throw new Error('not_found');
      if (!q.credGet.get(id)) throw new Error('no_password');
      const pendingAt = clock.now();
      q.credSetPending.run(hashMqttPassword(password), pendingAt, id);
      return { pendingAt };
    },
    clearGatewayMqttPending: (id) => q.credClearPending.run(id).changes > 0,
    // The gateway is back on the new password: it becomes the only one. False when nothing was pending.
    promoteGatewayMqttPending: (id) => { const now = clock.now(); return q.credPromote.run(now, now, id).changes > 0; },
    // export-mqtt (Mosquitto) wrote the pending password as the ONLY one for that user: from then on a gateway that is Online has the new password.
    markMqttPendingExported: () => q.credMarkExported.run(clock.now()).changes,
    promoteExportedMqttPending: (id) => { const now = clock.now(); return q.credPromoteExported.run(now, now, id).changes > 0; },
    // true once after a promotion (so the backend can audit a promotion that the broker did at login time)
    takeMqttPromoted: (id) => (q.credPromotedGet.get(id)?.promoted_at != null ? q.credPromotedClear.run(id).changes > 0 : false),
    // Every live gateway with its hash or null, for the Mosquitto passwd export (a deleted gateway has no line = cannot log in).
    listGatewayMqtt: () => q.credList.all().map((r) => ({ id: r.id, topic: r.topic, hash: r.hash ?? null, setAt: r.set_at ?? null })),

    // A gateway heard this sensor (even when its reading was a duplicate of another gateway's): remember its RSSI and
    // re-pick the gateway that "owns" the sensor.
    noteHeard({ sensorId, gatewayId, rssi = null, ts }) {
      q.heardUpsert.run(sensorId, gatewayId, rssi, ts);
      const rows = q.heardRecent.all(sensorId, ts - HEARD_WINDOW_MS);
      const score = (r) => (r.rssi == null ? -Infinity : r.rssi);
      const cur = getSensor(sensorId);
      const current = rows.find((r) => r.gateway_id === cur?.gateway_id);
      let best = rows[0];
      for (const r of rows) if (score(r) > score(best) || (score(r) === score(best) && r.last_seen < best.last_seen && score(r) !== -Infinity)) best = r;
      // no RSSI anywhere: keep the first (current) one while it is still being heard
      if (current && (score(best) - score(current) < SWITCH_MARGIN_DB || score(best) === -Infinity)) best = current;
      if (best.gateway_id !== cur?.gateway_id) q.sensorGw.run(best.gateway_id, sensorId);
    },
    // Sensors this gateway has heard since `since` (the install page waits for the first ones).
    listSensorsHeardBy: (gatewayId, since) => q.heardByGateway.all(gatewayId, since),
    listSensorGateways(sensorId) {
      const owner = getSensor(sensorId)?.gateway_id;
      return q.heardList.all(sensorId).map((r) => ({ ...r, used: r.gatewayId === owner }));
    },

    // Any message from a gateway proves it is alive. An unknown topic becomes a new gateway (a deleted gateway's topic was renamed
    // on delete, so it also comes back as a brand-new unknown gateway, never as the deleted one).
    touchGateway(topic) {
      if (typeof topic !== 'string' || !GATEWAY_RE.test(topic)) throw new Error('invalid_gateway');
      const now = clock.now();
      const gw = q.gwByTopic.get(topic);
      if (!gw) {
        q.gwInsert.run(topic, topic, now);
        return q.gwByTopic.get(topic);
      }
      q.gwSeen.run(now, gw.id);
      return q.gwByTopic.get(topic);
    },
    setGatewayOnline(topic, online) {
      q.gwOnline.run(online ? 1 : 0, clock.now(), topic);
      return q.gwByTopic.get(topic);
    },
    // Live gateways only.
    listGateways: () => q.gwList.all(),
    getGateway: (id) => q.gwById.get(id),
    renameGateway(id, name) {
      if (!q.gwById.get(id)) throw new Error('not_found');
      q.gwRename.run(name, id);
      return q.gwById.get(id);
    },
    // "ลบ gateway": no way back. MQTT credentials and sensor links go; the row stays (history points at it) with a renamed topic.
    // Closing its incidents is the caller's job (devices/lifecycle.js). Returns the gateway as it was + how many sensors lost it.
    deleteGateway(id) {
      const gw = q.gwById.get(id);
      if (!gw) throw new Error('not_found');
      return db.transaction(() => {
        q.gwDeleteCred.run(id);
        q.gwDeleteHeard.run(id);
        const unlinkedSensors = q.gwUnlinkSensors.run(id).changes;
        q.gwDelete.run(clock.now(), id);
        return { gateway: gw, unlinkedSensors };
      })();
    },

    // A deleted sensor that is heard again comes back EXACTLY like a first discovery (registered 0, no centre, no position,
    // named after the label, a new added_at). Its old data and (closed) incidents stay. Returns the live row; that row also
    // has `rediscovered: true` when this very call brought a deleted sensor back (ingest audits it without a second lookup).
    ensureSensor({ mac, gatewayId, label }) {
      const existing = q.sensorByMac.get(mac);
      if (existing && existing.deleted_at != null) {
        q.sensorRediscover.run(label ?? mac, gatewayId, clock.now(), existing.id);
        return { ...getSensor(existing.id), rediscovered: true };
      }
      if (existing) {
        // only a sensor without a gateway adopts this one; afterwards noteHeard() decides (so two gateways do not flip it back and forth)
        if (existing.gateway_id == null) q.sensorGw.run(gatewayId, existing.id);
        return getSensor(existing.id);
      }
      const info = q.sensorInsert.run(mac, label ?? mac, gatewayId, clock.now());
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
        q.sensorRestore.run(name, roomId, state, clock.now(), existing.id);
        return getSensor(existing.id);
      }
      return getSensor(Number(q.sensorCreate.run(mac, name, roomId, state, clock.now()).lastInsertRowid));
    },
    // Hard delete when an admin added the sensor and it has no data at all (typed a wrong MAC); otherwise soft delete.
    // A MAC a gateway has heard (registered = 0, or gateway_id set) is always soft-deleted; when it is heard again it comes back
    // as a discovered sensor (ensureSensor).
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
      const sql = `SELECT * FROM sensors${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY COALESCE(added_at, 0), id`;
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
      // any admin edit (name, centre, position, state) means the sensor is registered, not just heard; the first time (a
      // discovered sensor is added to the system) it also gets its added_at, which decides the list order
      if (cur.registered === 0) q.sensorRegister.run(clock.now(), id);
      db.prepare('UPDATE sensors SET name=?, room_id=?, x_m=?, y_m=?, state=?, registered=1 WHERE id=?')
        .run(next.name, next.room_id, next.x_m, next.y_m, next.state, id);
      return getSensor(id);
    },
    // What a "ล้างประวัติเดิม" would delete: rows + time span of the readings, gateways heard, calibration sessions.
    sensorHistory(id) {
      const raw = q.histRaw.get(id);
      const m1 = q.hist1m.get(id);
      const froms = [raw.from_ts, m1.from_ts].filter((v) => v != null);
      const tos = [raw.to_ts, m1.to_ts].filter((v) => v != null);
      const gateways = q.histGw.get(id).n;
      const calibrations = q.histCal.get(id).n;
      return {
        rawRows: raw.n, minuteRows: m1.n, gateways, calibrations,
        from: froms.length ? Math.min(...froms) : null,
        to: tos.length ? Math.max(...tos) : null,
        hasHistory: raw.n + m1.n + gateways + calibrations > 0,
      };
    },
    // Deletes the readings, gateway links and calibration of one sensor (incidents are kept). Returns the counts.
    wipeSensorHistory(id) {
      if (!getSensor(id)) throw new Error('not_found');
      return db.transaction(() => {
        const before = repo.sensorHistory(id);
        q.wipeRaw.run(id);
        q.wipe1m.run(id);
        q.wipeGw.run(id);
        q.wipeCalPoints.run(id);
        q.wipeCal.run(id);
        q.wipeOffset.run(id);
        return before;
      })();
    },
    setSensorOffset(id, offsetC, at) {
      q.sensorOffset.run(offsetC, at, id);
    },
    resetSensorOffset(id) {
      q.sensorOffsetReset.run(id);
    },

    // Live centres only (deleted/archived ones are never listed).
    listRooms: () => q.roomList.all().map(withHours),
    // Returns archived rooms too (archived_at set) so history pages keep working by URL.
    getRoom,
    // Soft delete helpers — orchestrated (incidents, audit) by devices/archive.js.
    markRoomArchived(id, at) { q.roomArchive.run(at, id); return getRoom(id); },
    // Sensors leave the centre but keep readings + calibration; their position belonged to the plan, so it is cleared.
    // `at` = the archive time.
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
        'model3d_offset_x', 'model3d_offset_z', 'model3d_offset_y'], patch);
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
  return repo;
}
