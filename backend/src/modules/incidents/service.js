import { createMinConfidence } from '../analysis/min-confidence.js';
import { tempDirection } from '../../../../shared/incidentText.js';
import { isSimulatedMac } from '../../../../shared/simMac.js';
import { isOpenAt } from '../devices/hours.js';

const MIN = 60000;
const ACTIVE = "('open','technician_requested')";
const HOUR = 3600000;
// Graph window starts this long before the incident opened, and is thinned to at most MAX_POINTS per line.
const GRAPH_LEAD_MS = 2 * HOUR;
const MAX_POINTS = 600;
const NEARBY_SENSORS = 3;
// Offline rules are flap-protected: a target that drops again soon after its incident auto-resolved re-opens that incident.
const FLAP_RULES = new Set(['gateway_offline', 'sensor_offline']);

const ROOM_EXPR = `CASE i.target_kind
  WHEN 'sensor' THEN (SELECT room_id FROM sensors WHERE id = i.target_id)
  WHEN 'ac' THEN (SELECT room_id FROM ac_units WHERE id = i.target_id)
  WHEN 'ac_zone' THEN (SELECT room_id FROM ac_units WHERE id = i.target_id)
  ELSE NULL END`;
// A sensor that was unassigned (its centre was archived) falls back to the centre recorded when the incident opened.
const ROOM_OF = `COALESCE(${ROOM_EXPR}, CASE WHEN i.target_kind IN ('sensor','ac','ac_zone') AND json_valid(i.detail)
  THEN json_extract(i.detail, '$.roomId') END)`;

function parseDetail(row) {
  if (!row) return row;
  return { ...row, detail: row.detail ? JSON.parse(row.detail) : null };
}

// Incidents opened before the direction was stored (detail.direction) are told apart by the value that opened them.
function withDirection(row, bounds) {
  if (row.type !== 'temp_out_of_range') return row;
  const direction = tempDirection(row, bounds);
  return direction && row.detail?.direction !== direction ? { ...row, detail: { ...(row.detail ?? {}), direction } } : row;
}

export function createIncidentsService({ db, bus, clock, timezone = 'Asia/Bangkok' }) {
  const q = {
    active: db.prepare(`SELECT * FROM incidents WHERE type = ? AND target_kind = ? AND target_id = ? AND state IN ${ACTIVE}`),
    insert: db.prepare(`INSERT INTO incidents(type, target_kind, target_id, state, opened_at, trigger_value, notify_count, last_notified_at, detail)
      VALUES (?, ?, ?, 'open', ?, ?, 1, ?, ?)`),
    byId: db.prepare('SELECT * FROM incidents WHERE id = ?'),
    setDetail: db.prepare('UPDATE incidents SET detail = ? WHERE id = ?'),
    setState: db.prepare('UPDATE incidents SET state = ?, closed_at = ? WHERE id = ?'),
    event: db.prepare('INSERT INTO incident_events(incident_id, at, actor_user_id, action, note, channel) VALUES (?, ?, ?, ?, ?, ?)'),
    events: db.prepare(`SELECT e.id, e.at, e.actor_user_id, u.display_name AS actor_name, e.action, e.note, e.channel
      FROM incident_events e LEFT JOIN users u ON u.id = e.actor_user_id WHERE e.incident_id = ? ORDER BY e.at, e.id`),
    openForReminder: db.prepare("SELECT * FROM incidents WHERE state = 'open'"),
    rule: db.prepare('SELECT repeat_max, repeat_interval_min FROM alert_rules WHERE rule_key = ?'),
    bump: db.prepare('UPDATE incidents SET notify_count = notify_count + 1, last_notified_at = ? WHERE id = ?'),
    sensor: db.prepare('SELECT s.name, s.mac, s.deleted_at, s.room_id, r.name AS room_name, r.archived_at FROM sensors s LEFT JOIN rooms r ON r.id = s.room_id WHERE s.id = ?'),
    roomById: db.prepare('SELECT id, name, archived_at FROM rooms WHERE id = ?'),
    activeOfRoom: db.prepare(`SELECT i.id FROM incidents i WHERE i.state IN ${ACTIVE} AND ${ROOM_OF} = ? ORDER BY i.id`),
    gateway: db.prepare('SELECT name, topic FROM gateways WHERE id = ?'),
    // the sensors that go dark with a gateway (for the "ผลกระทบ" line of its message), and the centres they sit in
    gatewaySensors: db.prepare(`SELECT s.id, r.name AS room_name FROM sensors s LEFT JOIN rooms r ON r.id = s.room_id AND r.archived_at IS NULL
      WHERE s.gateway_id = ? AND s.state = 'active' AND s.deleted_at IS NULL ORDER BY s.id`),
    // highest / lowest minute average of a sensor while its temperature incident lasted
    peak: db.prepare('SELECT MAX(avg) AS max, MIN(avg) AS min FROM readings_1m WHERE sensor_id = ? AND ts_min >= ? AND ts_min <= ?'),
    userName: db.prepare('SELECT display_name FROM users WHERE id = ?'),
    lastOfTarget: db.prepare('SELECT * FROM incidents WHERE type = ? AND target_kind = ? AND target_id = ? ORDER BY id DESC LIMIT 1'),
    reopen: db.prepare("UPDATE incidents SET state = 'open', closed_at = NULL, trigger_value = ?, notify_count = 1, last_notified_at = ?, detail = ? WHERE id = ?"),
    flapParams: db.prepare('SELECT params FROM alert_rules WHERE rule_key = ?'),
    // still-active incidents whose target is this sensor / AC / gateway (an ac_zone also belongs to every AC listed in detail.acIds)
    activeOfTarget: db.prepare(`SELECT id FROM incidents WHERE state IN ${ACTIVE} AND target_kind = ? AND target_id = ? ORDER BY id`),
    activeOfAcMember: db.prepare(`SELECT i.id FROM incidents i WHERE i.state IN ${ACTIVE} AND i.target_kind = 'ac_zone' AND json_valid(i.detail)
      AND EXISTS (SELECT 1 FROM json_each(i.detail, '$.acIds') WHERE value = ?) ORDER BY i.id`),
    // opening hours for the reminder loop (b8: a temperature incident never reminds while its centre is closed)
    hoursOf: db.prepare('SELECT weekday, open_time, close_time FROM room_hours WHERE room_id = ? ORDER BY weekday'),
    // target liveness for the reminder loop
    ruleState: db.prepare('SELECT state FROM rule_state WHERE rule_key = ? AND target_kind = ? AND target_id = ?'),
    sensorLive: db.prepare("SELECT 1 FROM sensors s JOIN rooms r ON r.id = s.room_id WHERE s.id = ? AND s.state = 'active' AND s.deleted_at IS NULL AND r.archived_at IS NULL"),
    acLive: db.prepare('SELECT 1 FROM ac_units a JOIN rooms r ON r.id = a.room_id WHERE a.id = ? AND a.active = 1 AND r.archived_at IS NULL'),
    gatewayLive: db.prepare('SELECT 1 FROM gateways WHERE id = ? AND deleted_at IS NULL'),
    ac: db.prepare('SELECT a.name, a.code, a.room_id, r.name AS room_name, r.archived_at FROM ac_units a LEFT JOIN rooms r ON r.id = a.room_id WHERE a.id = ?'),
    acById: db.prepare('SELECT id, code, name, room_id, x_m, y_m FROM ac_units WHERE id = ?'),
    roomSensors: db.prepare(`SELECT id, name, x_m, y_m FROM sensors
      WHERE room_id = ? AND state = 'active' AND x_m IS NOT NULL AND y_m IS NOT NULL`),
  };
  const minConfidence = createMinConfidence(db);
  const settingStmt = db.prepare('SELECT value FROM settings WHERE key = ?');
  const setting = (key) => { const r = settingStmt.get(key); return r ? Number(JSON.parse(r.value)) : NaN; };
  const tempBounds = () => ({ min: setting('temp_min'), max: setting('temp_max') });
  let timer = null;
  const unsubs = [];

  const changed = (id, state) => bus.emit('incident.changed', { id, state });
  const log = (id, userId, action, note = null, channel = null) => q.event.run(id, clock.now(), userId, action, note, channel);

  // The latest incident of this target when it auto-resolved less than the rule's reopen_within_min ago (never a human-closed one).
  function reopenCandidate(ruleKey, targetKind, targetId, now) {
    if (!FLAP_RULES.has(ruleKey)) return null;
    const row = q.flapParams.get(ruleKey);
    const within = row ? Number(JSON.parse(row.params).reopen_within_min ?? 0) : 0;
    if (!(within > 0)) return null;
    const last = q.lastOfTarget.get(ruleKey, targetKind, targetId);
    return last && last.state === 'auto_resolved' && last.closed_at != null && now - last.closed_at <= within * MIN ? last : null;
  }

  function patchDetail(row, fn) {
    const d = row.detail ? JSON.parse(row.detail) : {};
    fn(d);
    q.setDetail.run(JSON.stringify(d), row.id);
    changed(row.id, row.state);
  }

  // A human-owned (technician_requested) offline incident whose device came back and dropped again: count from the new outage.
  function noteOfflineAgain(existing, detail) {
    if (!FLAP_RULES.has(existing.type) || existing.state !== 'technician_requested' || !existing.detail) return;
    if (typeof JSON.parse(existing.detail).onlineAt !== 'number') return;
    patchDetail(existing, (d) => {
      delete d.onlineAt;
      if (typeof detail?.offlineSince === 'number') d.offlineSince = detail.offlineSince;
      if (detail?.neverReported !== true) delete d.neverReported; // it has reported since: the new outage is a normal "ออฟไลน์"
    });
  }

  function onSignal({ ruleKey, targetKind, targetId, signal, value, detail }) {
    const existing = q.active.get(ruleKey, targetKind, targetId);
    const now = clock.now();
    if (signal === 'trigger') {
      if (existing) {
        noteOfflineAgain(existing, detail);
        return;
      }
      const prev = reopenCandidate(ruleKey, targetKind, targetId, now);
      if (prev) {
        const merged = { ...(prev.detail ? JSON.parse(prev.detail) : {}), ...(detail ?? {}) };
        if (detail?.neverReported !== true) delete merged.neverReported; // reported in between: no longer "ยังไม่เคยส่งข้อมูล"
        merged.flaps = (merged.flaps ?? 0) + 1;
        merged.lastReopenedAt = now; // when the outage now being counted began (the page shows it next to "เปิดเมื่อ")
        db.transaction(() => {
          q.reopen.run(value ?? null, now, JSON.stringify(merged), prev.id);
          log(prev.id, null, 'reopened');
        })();
        bus.emit('incident.notify', { incidentId: prev.id, kind: 'reopened' });
        changed(prev.id, 'open');
        return;
      }
      let id;
      db.transaction(() => {
        const info = q.insert.run(ruleKey, targetKind, targetId, now, value ?? null, now, JSON.stringify(detail ?? {}));
        id = Number(info.lastInsertRowid);
        log(id, null, 'opened');
      })();
      bus.emit('incident.notify', { incidentId: id, kind: 'opened' });
      changed(id, 'open');
    } else if (signal === 'clear') {
      if (!existing) return;
      if (existing.state !== 'open') {
        // technician_requested is closed by a human only, but the page must stop counting "offline for N min" once the device is back
        if (FLAP_RULES.has(ruleKey)) patchDetail(existing, (d) => { d.onlineAt = now; });
        return;
      }
      db.transaction(() => {
        q.setState.run('auto_resolved', now, existing.id);
        // temperature / battery: keep the value it came back with (the opening value is trigger_value); offline "values" are durations
        if (!FLAP_RULES.has(ruleKey) && Number.isFinite(value)) {
          q.setDetail.run(JSON.stringify({ ...(existing.detail ? JSON.parse(existing.detail) : {}), clearValue: value }), existing.id);
        }
        log(existing.id, null, 'auto_resolved');
      })();
      bus.emit('incident.notify', { incidentId: existing.id, kind: 'recovered' });
      changed(existing.id, 'auto_resolved');
    }
  }

  function need(id) {
    const row = q.byId.get(id);
    if (!row) throw new Error('not_found');
    return row;
  }

  function transition(id, userId, from, to, action, note, channel = null) {
    const row = need(id);
    if (!from.includes(row.state)) throw new Error('invalid_transition');
    db.transaction(() => {
      q.setState.run(to, to === 'resolved' ? clock.now() : null, id);
      log(id, userId, action, note ?? null, channel);
    })();
    changed(id, to);
    return parseDetail(q.byId.get(id));
  }

  // Defence in depth: an incident whose target was switched off / deleted must never remind again, even if it was
  // somehow left open (closeForTarget normally closes it at that moment).
  function targetLive(inc) {
    if (inc.target_kind === 'sensor') return Boolean(q.sensorLive.get(inc.target_id));
    if (inc.target_kind === 'ac' || inc.target_kind === 'ac_zone') return Boolean(q.acLive.get(inc.target_id));
    if (inc.target_kind === 'gateway') return Boolean(q.gatewayLive.get(inc.target_id));
    return true;
  }

  // The temperature rule is checked only while the centre is open: no reminder while it is closed (no opening hours = 24 h).
  function closedNow(inc, now) {
    if (inc.type !== 'temp_out_of_range' || inc.target_kind !== 'sensor') return false;
    const s = q.sensor.get(inc.target_id);
    if (!s || s.room_id == null) return false;
    const hours = q.hoursOf.all(s.room_id);
    return hours.length > 0 && !isOpenAt(hours, now, timezone);
  }

  function tickReminders() {
    const now = clock.now();
    for (const inc of q.openForReminder.all()) {
      const rule = q.rule.get(inc.type);
      if (!rule) continue;
      if (!targetLive(inc)) continue;
      if (closedNow(inc, now)) continue;
      if (inc.notify_count - 1 >= rule.repeat_max) continue;
      if (now - (inc.last_notified_at ?? inc.opened_at) < rule.repeat_interval_min * MIN) continue;
      q.bump.run(now, inc.id);
      log(inc.id, null, 'reminder');
      bus.emit('incident.notify', { incidentId: inc.id, kind: 'reminder' });
    }
  }

  // Normal close path for admin / automatic closes: state 'resolved', one timeline event with `note`, incident.changed for
  // realtime. Deliberately no incident.notify (no Telegram message).
  function closeIds(ids, userId, note) {
    db.transaction(() => {
      for (const id of ids) {
        q.setState.run('resolved', clock.now(), id);
        log(id, userId, 'resolved', note);
      }
    })();
    for (const id of ids) changed(id, 'resolved');
    return ids;
  }

  // Is the condition that opened this incident still true right now? The rules engine keeps `active` per (rule, target); it only
  // goes false once the target is normal again (an offline sensor that sends data, a temperature back inside the range ...).
  // A closed incident is never "still abnormal".
  function stillAbnormal(inc) {
    if (inc.state !== 'open' && inc.state !== 'technician_requested') return false;
    const isActive = (kind, id) => {
      const row = q.ruleState.get(inc.type, kind, id);
      if (!row) return false;
      try {
        return JSON.parse(row.state)?.active === true;
      } catch {
        return false;
      }
    };
    if (inc.target_kind === 'ac_zone') {
      // the engine keeps one state per AC unit (never per zone): the zone is still abnormal while any unit listed in it is
      let acIds = [inc.target_id];
      try {
        const listed = inc.detail ? JSON.parse(inc.detail).acIds : null;
        if (Array.isArray(listed) && listed.length) acIds = listed;
      } catch {
        // keep the first unit only
      }
      return acIds.some((id) => isActive('ac', id));
    }
    return isActive(inc.target_kind, inc.target_id);
  }

  function targetInfo(inc) {
    const detail = inc.detail ? JSON.parse(inc.detail) : {};
    let t = { name: null, roomId: null, roomName: null, roomArchived: false };
    if (inc.target_kind === 'sensor') {
      const s = q.sensor.get(inc.target_id);
      if (s) t = { name: s.deleted_at != null ? `${s.name} (ลบแล้ว)` : s.name, roomId: s.room_id, roomName: s.room_name, roomArchived: s.archived_at != null, simulated: isSimulatedMac(s.mac) };
      // unassigned when its centre was archived: the centre it belonged to when the incident opened
      if (s && s.room_id == null && detail.roomId != null) {
        const r = q.roomById.get(detail.roomId);
        if (r) t = { ...t, roomId: r.id, roomName: r.name, roomArchived: r.archived_at != null };
      }
    } else if (inc.target_kind === 'gateway') {
      const g = q.gateway.get(inc.target_id);
      if (g) {
        t.name = g.name;
        t.topic = g.topic;
        const sensors = q.gatewaySensors.all(inc.target_id);
        t.impact = { sensors: sensors.length, rooms: [...new Set(sensors.map((x) => x.room_name).filter(Boolean))] };
      }
    } else {
      const a = q.ac.get(inc.target_id);
      if (a) t = { name: inc.target_kind === 'ac_zone' && detail.codes ? detail.codes : a.code, roomId: a.room_id, roomName: a.room_name, roomArchived: a.archived_at != null };
    }
    return t;
  }

  // Estimated AC temperature (+ nearest sensors) around an AC incident. Estimates only — never a confidence value.
  function acGraph(id) {
    const row = q.byId.get(id);
    if (!row) throw new Error('not_found');
    if (row.target_kind !== 'ac' && row.target_kind !== 'ac_zone') throw new Error('not_ac_incident');
    const detail = row.detail ? JSON.parse(row.detail) : {};
    const ids = Array.isArray(detail.acIds) && detail.acIds.length ? detail.acIds : [row.target_id];
    const acs = ids.map((i) => q.acById.get(i)).filter(Boolean);
    const from = row.opened_at - GRAPH_LEAD_MS;
    const to = row.closed_at ?? clock.now();
    const bucket = Math.max(MIN, Math.ceil((to - from) / MAX_POINTS / MIN) * MIN);
    const estimates = db.prepare(`SELECT ts_min - (ts_min % @b) AS ts, AVG(est_temp) AS est, AVG(confidence) AS conf FROM ac_estimates_1m
      WHERE ac_id = @id AND ts_min >= @from AND ts_min <= @to GROUP BY ts ORDER BY ts`);
    const readings = db.prepare(`SELECT ts_min - (ts_min % @b) AS ts, AVG(avg) AS avg FROM readings_1m
      WHERE sensor_id = @id AND ts_min >= @from AND ts_min <= @to GROUP BY ts ORDER BY ts`);
    const round = (v) => Math.round(v * 100) / 100;
    // better-sqlite3 binds numbers as REAL, so `/` would not floor; `%` always works on integers.
    const win = { b: bucket, from, to };
    const min = minConfidence();
    let sensors = [];
    if (acs.length) {
      const cx = acs.reduce((n, a) => n + a.x_m, 0) / acs.length;
      const cy = acs.reduce((n, a) => n + a.y_m, 0) / acs.length;
      sensors = q.roomSensors.all(acs[0].room_id)
        .map((s) => ({ ...s, d: Math.hypot(s.x_m - cx, s.y_m - cy) }))
        .sort((a, b) => a.d - b.d || a.id - b.id)
        .slice(0, NEARBY_SENSORS)
        .map((s) => ({
          sensorId: s.id,
          name: s.name,
          points: readings.all({ ...win, id: s.id }).map((p) => ({ ts: p.ts, avg: round(p.avg) })),
        }))
        .filter((s) => s.points.length);
    }
    return {
      from,
      to,
      bucketMin: bucket / MIN,
      acs: acs.map((a) => ({
        acId: a.id,
        code: a.code,
        name: a.name,
        // `enough` (boolean) instead of the confidence itself; when false the estimate is withheld → UI shows "~ ข้อมูลไม่พอ".
        points: estimates.all({ ...win, id: a.id }).map((p) => {
          const enough = p.conf >= min;
          return { ts: p.ts, est: enough ? round(p.est) : null, enough };
        }),
      })),
      sensors,
    };
  }

  return {
    acGraph,
    start() {
      unsubs.push(bus.on('rule.signal', onSignal));
      timer = clock.setInterval(tickReminders, MIN);
    },
    stop() {
      while (unsubs.length) unsubs.pop()();
      if (timer !== null) clock.clearInterval(timer);
      timer = null;
    },
    onSignal,
    tickReminders,
    // Archiving a centre: every still-active incident of it is closed as 'resolved' by the admin with `note`.
    // Deliberately no incident.notify (no Telegram message). Returns the closed ids. Call before the sensors are unassigned.
    closeForRoom(roomId, userId, note) {
      return closeIds(q.activeOfRoom.all(roomId).map((r) => r.id), userId, note);
    },
    // A sensor / AC / gateway was switched off, deleted, moved out of its centre or deleted: its still-active incidents can
    // never clear (the rules no longer evaluate it), so close them as 'resolved' by `userId` with `note`. No incident.notify
    // (no Telegram message) and the reminder loop never sees them again. Returns the closed ids.
    closeForTarget(kind, targetId, userId, note) {
      const ids = new Set(q.activeOfTarget.all(kind, targetId).map((r) => r.id));
      if (kind === 'ac') {
        // an AC is the target of 'ac' incidents, the first AC of an 'ac_zone', and a member of every zone listing it
        for (const r of q.activeOfTarget.all('ac_zone', targetId)) ids.add(r.id);
        for (const r of q.activeOfAcMember.all(targetId)) ids.add(r.id);
      }
      return closeIds([...ids].sort((a, b) => a - b), userId, note);
    },
    countActiveForRoom: (roomId) => q.activeOfRoom.all(roomId).length,
    // telegram: can the message really be sent (bot token + chat id set)? When not, nothing is queued — it would otherwise go
    // out by surprise the day Telegram is set up — and the timeline event records channel 'none' so every viewer sees staff must call.
    requestTechnician(id, userId, note, { telegram = true } = {}) {
      const r = transition(id, userId, ['open'], 'technician_requested', 'technician_requested', note, telegram ? 'telegram' : 'none');
      // one Telegram message that a human asked for a technician (with the staff note); no reminders follow, no flap throttle
      if (telegram) bus.emit('incident.notify', { incidentId: id, kind: 'technician_requested', note: note ?? null, by: q.userName.get(userId)?.display_name ?? null });
      return r;
    },
    resolve: (id, userId, note) => transition(id, userId, ['open', 'technician_requested'], 'resolved', 'resolved', note),
    addNote(id, userId, note) {
      if (typeof note !== 'string' || note.length < 1 || note.length > 1000) throw new Error('invalid_note');
      need(id);
      log(id, userId, 'note', note);
      changed(id, q.byId.get(id).state);
    },
    list({ state, type, roomId, from, to, limit = 50, before } = {}) {
      const where = [];
      const args = {};
      if (state === 'active') where.push("i.state IN ('open','technician_requested')");
      else if (state === 'closed') where.push("i.state IN ('auto_resolved','resolved')");
      else if (state) { where.push('i.state = @state'); args.state = state; }
      if (type) { where.push('i.type = @type'); args.type = type; }
      if (roomId !== undefined) { where.push(`${ROOM_OF} = @roomId`); args.roomId = roomId; }
      if (from !== undefined) { where.push('i.opened_at >= @from'); args.from = from; }
      if (to !== undefined) { where.push('i.opened_at < @to'); args.to = to; }
      if (before !== undefined) { where.push('i.opened_at < @before'); args.before = before; }
      args.limit = Math.min(Math.max(1, limit), 200);
      const rows = db.prepare(`SELECT i.* FROM incidents i ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY i.opened_at DESC, i.id DESC LIMIT @limit`).all(args);
      const bounds = tempBounds();
      return rows.map((r) => ({ ...withDirection(parseDetail(r), bounds), target: targetInfo(r) }));
    },
    get(id) {
      const row = q.byId.get(id);
      if (!row) return null;
      const inc = withDirection(parseDetail(row), tempBounds());
      const out = { ...inc, target: targetInfo(row), stillAbnormal: stillAbnormal(row), events: q.events.all(id) };
      // temperature: how high / low it went while the incident lasted (the recovery message and the page say it)
      if (row.type === 'temp_out_of_range' && row.target_kind === 'sensor') {
        const from = Math.floor(row.opened_at / MIN) * MIN;
        const p = q.peak.get(row.target_id, from, row.closed_at ?? clock.now());
        out.peak = p && p.max != null ? { max: p.max, min: p.min } : null;
      }
      return out;
    },
  };
}
