import { tempOutOfRange, sensorOffline, gatewayOffline, lowBattery } from './evaluators.js';
import { acZoneHotter, acBaselineDev, acSlowCooldown } from './acEvaluators.js';
import { zonedParts } from '../../core/time.js';
import { isOpenAt, minutesSinceOpen, getOpenWindow } from '../devices/hours.js';

// A gateway that heard the sensor within this long before its last reading still counts as one that carried it (= devices/repo HEARD_WINDOW_MS).
const HEARD_WINDOW_MS = 10 * 60_000;
// A sensor and its gateway fall silent together, but the gateway's last message can be a little newer than the sensor's last reading:
// call the gateway "down" this much before the SENSOR rule (or its own rule, if shorter) would fire, so the sensor never opens its
// incident one tick earlier — but never after less silence than GW_MIN_DOWN_MS: a gateway talks about once a minute (TelePeriod 60),
// and one taken as down at every tick would hide every dead sensor behind it (gateway after_s 90 did).
const GW_MARGIN_MS = 60_000;
const GW_MIN_DOWN_MS = 90_000;

export function createRulesEngine({ db, bus, clock, settings, devices, timezone = 'Asia/Bangkok' }) {
  const clockTz = timezone;
  const q = {
    rule: db.prepare('SELECT * FROM alert_rules WHERE rule_key = ?'),
    getState: db.prepare('SELECT state FROM rule_state WHERE rule_key = ? AND target_kind = ? AND target_id = ?'),
    putState: db.prepare(`INSERT INTO rule_state(rule_key, target_kind, target_id, state) VALUES (?, ?, ?, ?)
      ON CONFLICT(rule_key, target_kind, target_id) DO UPDATE SET state = excluded.state`),
    minuteAvg: db.prepare('SELECT avg FROM readings_1m WHERE sensor_id = ? AND ts_min = ?'),
    lastRaw: db.prepare('SELECT ts, battery FROM readings_raw WHERE sensor_id = ? ORDER BY ts DESC LIMIT 1'),
    // raw rows are purged after 30 days: the 1-minute history / the gateway link still prove that the sensor has reported once
    lastEver: db.prepare('SELECT MAX(ts) AS ts FROM (SELECT ts_min AS ts FROM readings_1m WHERE sensor_id = @id UNION ALL SELECT last_seen AS ts FROM sensor_gateways WHERE sensor_id = @id)'),
    lastBattery: db.prepare('SELECT battery FROM readings_raw WHERE sensor_id = ? AND battery IS NOT NULL ORDER BY ts DESC LIMIT 1'),
    gateway: db.prepare('SELECT * FROM gateways WHERE id = ?'),
    heard: db.prepare('SELECT gateway_id FROM sensor_gateways WHERE sensor_id = ? AND last_seen >= ?'),
    gwSensors: db.prepare("SELECT id, room_id FROM sensors WHERE gateway_id = ? AND state = 'active' AND deleted_at IS NULL"),
  };
  // False offline alerts (see docs/reviews + CLAUDE.md G1): the engine remembers when it started and which gateways were down.
  let startedAt = clock.now();
  const gwWasDown = new Map(); // gateway id -> was down at the last look
  const gwBackAt = new Map(); // gateway id -> when it was last seen coming back
  const unsubs = [];
  const graceTimers = new Map(); // gateway id -> timer that re-checks the gateway when its grace period ends

  function loadRule(key) {
    const row = q.rule.get(key);
    if (!row || !row.enabled) return null;
    return { params: JSON.parse(row.params) };
  }

  const readState = (ruleKey, kind, id) => {
    const row = q.getState.get(ruleKey, kind, id);
    return row ? JSON.parse(row.state) : null;
  };

  // Runs one evaluator and persists its state (no emit).
  function step(ruleKey, targetKind, targetId, evaluator, input, params, ctx) {
    const out = evaluator(readState(ruleKey, targetKind, targetId), input, params, ctx);
    q.putState.run(ruleKey, targetKind, targetId, JSON.stringify(out.state));
    return out;
  }

  // Runs one evaluator, persists its state and emits rule.signal when it produced a signal.
  function apply(ruleKey, targetKind, targetId, evaluator, input, params, ctx, detail = {}) {
    const out = step(ruleKey, targetKind, targetId, evaluator, input, params, ctx);
    if (out.signal) {
      bus.emit('rule.signal', { ruleKey, targetKind, targetId, signal: out.signal, value: out.value ?? null, detail: { ...detail, ...(out.detail ?? {}) } });
    }
  }

  // ---- AC rules A/B/C -------------------------------------------------------------------------
  const acq = {
    estimates: db.prepare('SELECT ac_id, est_temp, confidence FROM ac_estimates_1m WHERE ts_min = ? AND ac_id IN (SELECT id FROM ac_units WHERE room_id = ?)'),
    baseline: db.prepare('SELECT AVG(est_temp) AS avg, COUNT(*) AS n FROM ac_estimates_1m WHERE ac_id = ? AND ts_min BETWEEN ? AND ?'),
  };

  function median(values) {
    if (!values.length) return null;
    const s = [...values].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // Opening hours come from room.hours (room_hours, per weekday) via the shared hours helper.
  function openInfo(room, ms) {
    const p = zonedParts(ms, clockTz);
    return {
      withinOpenHours: isOpenAt(room.hours, ms, clockTz),
      minutesSinceOpen: minutesSinceOpen(room.hours, ms, clockTz),
      date: `${p.year}-${p.month}-${p.day}`,
    };
  }

  function baselineFor(acId, tsMin, params) {
    const win = params.window_min * 60000;
    let sum = 0;
    let days = 0;
    for (let d = 1; d <= params.baseline_days; d++) {
      const c = tsMin - d * 86400000;
      const r = acq.baseline.get(acId, c - win, c + win);
      if (r.n > 0) { sum += r.avg; days += 1; }
    }
    return { baseline: days ? sum / days : null, days };
  }

  // Merge adjacent active AC units (ordered by x) into one incident target per group.
  function emitGroups(ruleKey, room, acs, estById) {
    const groups = [];
    let run = [];
    for (const ac of acs) {
      const st = readState(ruleKey, 'ac', ac.id);
      if (st?.active) run.push(ac);
      else if (run.length) { groups.push(run); run = []; }
    }
    if (run.length) groups.push(run);

    const desired = groups.map((g) => {
      const confs = g.map((a) => estById.get(a.id)?.confidence).filter((c) => c !== undefined);
      const first = estById.get(g[0].id);
      return {
        targetKind: g.length > 1 ? 'ac_zone' : 'ac',
        targetId: g[0].id,
        value: first ? first.est_temp : null,
        detail: {
          roomId: room.id,
          acIds: g.map((a) => a.id),
          codes: g.length > 1 ? `${g[0].code}–${g[g.length - 1].code}` : g[0].code,
          confidence: confs.length ? Math.min(...confs) : null,
        },
      };
    });
    const prev = readState(ruleKey, 'room', room.id)?.keys ?? [];
    const key = (k, id) => `${k}:${id}`;
    const desiredKeys = new Set(desired.map((d) => key(d.targetKind, d.targetId)));
    for (const p of prev) {
      if (!desiredKeys.has(key(p.targetKind, p.targetId))) {
        bus.emit('rule.signal', { ruleKey, targetKind: p.targetKind, targetId: p.targetId, signal: 'clear', value: null, detail: { roomId: room.id } });
      }
    }
    for (const d of desired) {
      bus.emit('rule.signal', { ruleKey, targetKind: d.targetKind, targetId: d.targetId, signal: 'trigger', value: d.value, detail: d.detail });
    }
    q.putState.run(ruleKey, 'room', room.id, JSON.stringify({ keys: desired.map((d) => ({ targetKind: d.targetKind, targetId: d.targetId })) }));
  }

  function evaluateEstimates({ roomId, tsMin }) {
    const room = devices.getRoom(roomId);
    if (!room || room.archived_at != null) return; // archived centre: no AC rules
    const acs = devices.listAcUnits(roomId);
    const estById = new Map(acs.length ? acq.estimates.all(tsMin, roomId).map((r) => [r.ac_id, r]) : []);
    if (!estById.size) return; // no estimates (no online sensors) -> never evaluate
    const open = openInfo(room, tsMin);
    const tempMax = settings.get('temp_max');
    const rules = { A: loadRule('ac_zone_hotter'), B: loadRule('ac_baseline_dev'), C: loadRule('ac_slow_cooldown') };

    for (const ac of acs) {
      const e = estById.get(ac.id);
      if (!e) continue;
      const others = median(acs.filter((o) => o.id !== ac.id && estById.has(o.id)).map((o) => estById.get(o.id).est_temp));
      if (rules.A) {
        step('ac_zone_hotter', 'ac', ac.id, acZoneHotter,
          { est: e.est_temp, confidence: e.confidence, othersMedian: others, withinOpenHours: open.withinOpenHours }, rules.A.params, {});
      }
      if (rules.B) {
        const b = baselineFor(ac.id, tsMin, rules.B.params);
        step('ac_baseline_dev', 'ac', ac.id, acBaselineDev,
          { est: e.est_temp, baseline: b.baseline, baselineDays: b.days, confidence: e.confidence }, rules.B.params, {});
      }
      if (rules.C) {
        step('ac_slow_cooldown', 'ac', ac.id, acSlowCooldown,
          { est: e.est_temp, othersMedian: others, tempMax, minutesSinceOpen: open.minutesSinceOpen, date: open.date, confidence: e.confidence },
          rules.C.params, {});
      }
    }
    if (rules.A) emitGroups('ac_zone_hotter', room, acs, estById);
    if (rules.B) emitGroups('ac_baseline_dev', room, acs, estById);
    if (rules.C) emitGroups('ac_slow_cooldown', room, acs, estById);
  }

  // Opening hours of a centre at `ms`: { open, floorTs } — floorTs = today's opening time while it is open and has opening hours.
  // A centre without any opening hours (no room_hours rows) works 24 h: always open, no floor.
  function hoursGate(room, ms) {
    if (!room?.hours?.length) return { open: true, floorTs: null };
    const w = getOpenWindow(room.hours, ms, clockTz);
    if (!w || ms < w.openMs || ms >= w.closeMs) return { open: false, floorTs: null };
    return { open: true, floorTs: w.openMs };
  }
  const roomsById = () => new Map(devices.listRooms().map((r) => [r.id, r]));

  // Which live gateways are down right now, and when each one last came back (memory only; a restart is covered by `startedAt`).
  function refreshGateways(now, gwRule) {
    const info = new Map();
    const sensorAfterS = loadRule('sensor_offline')?.params.after_s ?? Infinity;
    const downAfterMs = Math.max(Math.min(gwRule.params.after_s, sensorAfterS) * 1000 - GW_MARGIN_MS, GW_MIN_DOWN_MS);
    for (const gw of devices.listGateways()) {
      if (gw.last_seen == null) continue; // never connected: still being installed
      const down = gw.online !== 1 || now - gw.last_seen > downAfterMs;
      if (gwWasDown.get(gw.id) === true && !down) gwBackAt.set(gw.id, now);
      gwWasDown.set(gw.id, down);
      info.set(gw.id, { down, backAt: gwBackAt.get(gw.id) ?? null });
    }
    return info;
  }

  // Can a NEW sensor_offline open, and from when is the silence counted? (never applied to an incident that is already open)
  //   floor     = the silence is counted from here (opening time, a gateway's return): delays the incident by after_s
  //   sinceFloor = the outage is REPORTED as starting no earlier than here (opening time only): a gateway's return never shortens the text
  function sensorGate(sensor, lastTs, now, params, rooms, gwInfo) {
    const gate = hoursGate(rooms.get(sensor.room_id), now);
    let hold = !gate.open || now - startedAt < params.after_s * 1000;
    const sinceFloor = gate.floorTs ?? 0;
    let floor = sinceFloor;
    if (gwInfo.size) {
      const ids = new Set();
      if (sensor.gateway_id != null) ids.add(sensor.gateway_id);
      for (const r of q.heard.all(sensor.id, (lastTs ?? now) - HEARD_WINDOW_MS)) ids.add(r.gateway_id);
      const carriers = [...ids].map((id) => gwInfo.get(id)).filter(Boolean);
      if (carriers.length && carriers.every((c) => c.down)) hold = true; // the gateway incident covers it
      for (const c of carriers) if (c.backAt != null) floor = Math.max(floor, c.backAt); // after_s to start reporting again
    }
    return { hold, floor, sinceFloor };
  }

  // Same for a gateway: closed while every centre with active sensors on it is closed; after opening it gets after_s + grace_s
  // before it counts as offline, and the outage is reported as starting at the opening time (floor).
  function gatewayGate(gw, now, params) {
    let hold = now - startedAt < params.after_s * 1000;
    let floor = null;
    const live = roomsById();
    const gates = q.gwSensors.all(gw.id).filter((s) => live.has(s.room_id)).map((s) => hoursGate(live.get(s.room_id), now));
    if (gates.length) {
      const open = gates.filter((g) => g.open);
      if (!open.length) hold = true;
      else if (open.every((g) => g.floorTs != null)) {
        const opened = Math.min(...open.map((g) => g.floorTs));
        if (now < opened + (params.after_s + (params.grace_s ?? 0)) * 1000) hold = true;
        floor = opened;
      }
    }
    return { hold, floor };
  }

  function evaluateGateway(gw, now) {
    const rule = loadRule('gateway_offline');
    if (!rule) return;
    const open = readState('gateway_offline', 'gateway', gw.id)?.active === true;
    const gate = open ? { hold: false, floor: null } : gatewayGate(gw, now, rule.params);
    const lastSeen = gw.last_seen != null && gate.floor != null ? Math.max(gw.last_seen, gate.floor) : gw.last_seen;
    apply('gateway_offline', 'gateway', gw.id, gatewayOffline,
      { online: gw.online === 1, lastSeen, now, holdOpen: gate.hold }, rule.params, {}, { topic: gw.topic });
  }

  // An LWT "Offline" opens nothing by itself: re-check exactly when grace_s has passed (the minute tick would be up to 60 s late).
  function scheduleGraceCheck(gw) {
    clearTimeout0(gw.id);
    const rule = loadRule('gateway_offline');
    if (!rule || gw.online === 1 || !(rule.params.grace_s > 0)) return;
    const handle = clock.setTimeout(() => {
      graceTimers.delete(gw.id);
      const fresh = q.gateway.get(gw.id);
      if (fresh && fresh.deleted_at == null) evaluateGateway(fresh, clock.now());
    }, rule.params.grace_s * 1000);
    graceTimers.set(gw.id, handle);
  }
  function clearTimeout0(id) {
    if (graceTimers.has(id)) clock.clearTimeout(graceTimers.get(id));
    graceTimers.delete(id);
  }

  function evaluateMinute(tsMin) {
    const now = clock.now();
    const ctx = { tempMin: settings.get('temp_min'), tempMax: settings.get('temp_max') };
    const rules = {
      temp: loadRule('temp_out_of_range'),
      offline: loadRule('sensor_offline'),
      battery: loadRule('low_battery'),
    };
    const rooms = roomsById();
    const gwRule = loadRule('gateway_offline');
    const gwInfo = gwRule ? refreshGateways(now, gwRule) : new Map();
    for (const sensor of devices.listSensors({ state: 'active' })) {
      if (!rooms.has(sensor.room_id)) continue; // a sensor of an archived centre is not evaluated
      const detail = { roomId: sensor.room_id };
      if (rules.temp) {
        const row = q.minuteAvg.get(sensor.id, tsMin);
        // only checked while the centre is open (a centre without opening hours works 24 h)
        const closed = !hoursGate(rooms.get(sensor.room_id), tsMin).open;
        apply('temp_out_of_range', 'sensor', sensor.id, tempOutOfRange, { avg: row ? row.avg : null, closed }, rules.temp.params, ctx, detail);
      }
      const last = q.lastRaw.get(sensor.id);
      if (rules.offline) {
        const lastTs = last ? last.ts : (q.lastEver.get({ id: sensor.id })?.ts ?? null);
        const input = { lastTs, now, addedAt: sensor.added_at, holdOpen: false };
        if (readState('sensor_offline', 'sensor', sensor.id)?.active !== true) {
          const gate = sensorGate(sensor, lastTs, now, rules.offline.params, rooms, gwInfo);
          input.holdOpen = gate.hold;
          // the silence is counted from the opening time / the gateway's return (delays the incident) ...
          if (lastTs != null) input.lastTs = Math.max(lastTs, gate.floor);
          else input.addedAt = Number.isFinite(sensor.added_at) && sensor.added_at > 0 ? Math.max(sensor.added_at, gate.floor) : (gate.floor || null);
          // ... but the text says the outage began at the last reading / the opening time, not when the gateway came back
          const startedFrom = lastTs ?? (Number.isFinite(sensor.added_at) && sensor.added_at > 0 ? sensor.added_at : null);
          const since = Math.max(startedFrom ?? 0, gate.sinceFloor);
          if (since > 0) input.since = since;
        }
        apply('sensor_offline', 'sensor', sensor.id, sensorOffline, input, rules.offline.params, ctx, detail);
      }
      if (rules.battery) {
        const b = q.lastBattery.get(sensor.id);
        apply('low_battery', 'sensor', sensor.id, lowBattery, { battery: b ? b.battery : null }, rules.battery.params, ctx, detail);
      }
    }
    // deleted gateways are not listed; one the admin added but that never connected (last_seen NULL) is still being installed
    for (const gw of devices.listGateways()) if (gw.last_seen != null) evaluateGateway(gw, now);
  }

  return {
    evaluateMinute,
    evaluateEstimates,
    apply,
    loadRule,
    start() {
      startedAt = clock.now();
      unsubs.push(bus.on('minute.closed', ({ tsMin }) => evaluateMinute(tsMin)));
      unsubs.push(bus.on('estimates.updated', evaluateEstimates));
      unsubs.push(bus.on('gateway.status', ({ gatewayId }) => {
        const gw = q.gateway.get(gatewayId);
        if (!gw || gw.deleted_at != null) return;
        const gwRule = loadRule('gateway_offline');
        if (gwRule) refreshGateways(clock.now(), gwRule);
        evaluateGateway(gw, clock.now());
        scheduleGraceCheck(gw);
      }));
    },
    stop() {
      while (unsubs.length) unsubs.pop()();
      for (const id of [...graceTimers.keys()]) clearTimeout0(id);
    },
  };
}
