const MIN = 60000;
const ACTIVE = "('open','technician_requested')";

const ROOM_EXPR = `CASE i.target_kind
  WHEN 'sensor' THEN (SELECT room_id FROM sensors WHERE id = i.target_id)
  WHEN 'ac' THEN (SELECT room_id FROM ac_units WHERE id = i.target_id)
  WHEN 'ac_zone' THEN (SELECT room_id FROM ac_units WHERE id = i.target_id)
  ELSE NULL END`;

function parseDetail(row) {
  if (!row) return row;
  return { ...row, detail: row.detail ? JSON.parse(row.detail) : null };
}

export function createIncidentsService({ db, bus, clock }) {
  const q = {
    active: db.prepare(`SELECT * FROM incidents WHERE type = ? AND target_kind = ? AND target_id = ? AND state IN ${ACTIVE}`),
    insert: db.prepare(`INSERT INTO incidents(type, target_kind, target_id, state, opened_at, trigger_value, notify_count, last_notified_at, detail)
      VALUES (?, ?, ?, 'open', ?, ?, 1, ?, ?)`),
    byId: db.prepare('SELECT * FROM incidents WHERE id = ?'),
    setState: db.prepare('UPDATE incidents SET state = ?, closed_at = ? WHERE id = ?'),
    event: db.prepare('INSERT INTO incident_events(incident_id, at, actor_user_id, action, note) VALUES (?, ?, ?, ?, ?)'),
    events: db.prepare(`SELECT e.id, e.at, e.actor_user_id, u.display_name AS actor_name, e.action, e.note
      FROM incident_events e LEFT JOIN users u ON u.id = e.actor_user_id WHERE e.incident_id = ? ORDER BY e.at, e.id`),
    openForReminder: db.prepare("SELECT * FROM incidents WHERE state = 'open'"),
    rule: db.prepare('SELECT repeat_max, repeat_interval_min FROM alert_rules WHERE rule_key = ?'),
    bump: db.prepare('UPDATE incidents SET notify_count = notify_count + 1, last_notified_at = ? WHERE id = ?'),
    sensor: db.prepare('SELECT s.name, s.room_id, r.name AS room_name FROM sensors s LEFT JOIN rooms r ON r.id = s.room_id WHERE s.id = ?'),
    gateway: db.prepare('SELECT name FROM gateways WHERE id = ?'),
    ac: db.prepare('SELECT a.name, a.code, a.room_id, r.name AS room_name FROM ac_units a LEFT JOIN rooms r ON r.id = a.room_id WHERE a.id = ?'),
  };
  let timer = null;
  const unsubs = [];

  const changed = (id, state) => bus.emit('incident.changed', { id, state });
  const log = (id, userId, action, note = null) => q.event.run(id, clock.now(), userId, action, note);

  function onSignal({ ruleKey, targetKind, targetId, signal, value, detail }) {
    const existing = q.active.get(ruleKey, targetKind, targetId);
    const now = clock.now();
    if (signal === 'trigger') {
      if (existing) return;
      let id;
      db.transaction(() => {
        const info = q.insert.run(ruleKey, targetKind, targetId, now, value ?? null, now, JSON.stringify(detail ?? {}));
        id = Number(info.lastInsertRowid);
        log(id, null, 'opened');
      })();
      bus.emit('incident.notify', { incidentId: id, kind: 'opened' });
      changed(id, 'open');
    } else if (signal === 'clear') {
      if (!existing || existing.state !== 'open') return;
      db.transaction(() => {
        q.setState.run('auto_resolved', now, existing.id);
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

  function transition(id, userId, from, to, action, note) {
    const row = need(id);
    if (!from.includes(row.state)) throw new Error('invalid_transition');
    db.transaction(() => {
      q.setState.run(to, to === 'resolved' ? clock.now() : null, id);
      log(id, userId, action, note ?? null);
    })();
    changed(id, to);
    return parseDetail(q.byId.get(id));
  }

  function tickReminders() {
    const now = clock.now();
    for (const inc of q.openForReminder.all()) {
      const rule = q.rule.get(inc.type);
      if (!rule) continue;
      if (inc.notify_count - 1 >= rule.repeat_max) continue;
      if (now - (inc.last_notified_at ?? inc.opened_at) < rule.repeat_interval_min * MIN) continue;
      q.bump.run(now, inc.id);
      log(inc.id, null, 'reminder');
      bus.emit('incident.notify', { incidentId: inc.id, kind: 'reminder' });
    }
  }

  function targetInfo(inc) {
    const detail = inc.detail ? JSON.parse(inc.detail) : {};
    let t = { name: null, roomId: null, roomName: null };
    if (inc.target_kind === 'sensor') {
      const s = q.sensor.get(inc.target_id);
      if (s) t = { name: s.name, roomId: s.room_id, roomName: s.room_name };
    } else if (inc.target_kind === 'gateway') {
      const g = q.gateway.get(inc.target_id);
      if (g) t.name = g.name;
    } else {
      const a = q.ac.get(inc.target_id);
      if (a) t = { name: inc.target_kind === 'ac_zone' && detail.codes ? detail.codes : a.code, roomId: a.room_id, roomName: a.room_name };
    }
    return t;
  }

  return {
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
    requestTechnician: (id, userId, note) => transition(id, userId, ['open'], 'technician_requested', 'technician_requested', note),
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
      else if (state) { where.push('i.state = @state'); args.state = state; }
      if (type) { where.push('i.type = @type'); args.type = type; }
      if (roomId !== undefined) { where.push(`${ROOM_EXPR} = @roomId`); args.roomId = roomId; }
      if (from !== undefined) { where.push('i.opened_at >= @from'); args.from = from; }
      if (to !== undefined) { where.push('i.opened_at < @to'); args.to = to; }
      if (before !== undefined) { where.push('i.opened_at < @before'); args.before = before; }
      args.limit = Math.min(Math.max(1, limit), 200);
      const rows = db.prepare(`SELECT i.* FROM incidents i ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY i.opened_at DESC, i.id DESC LIMIT @limit`).all(args);
      return rows.map((r) => ({ ...parseDetail(r), target: targetInfo(r) }));
    },
    get(id) {
      const row = q.byId.get(id);
      if (!row) return null;
      return { ...parseDetail(row), target: targetInfo(row), events: q.events.all(id) };
    },
  };
}
