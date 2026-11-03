import { tempOutOfRange, sensorOffline, gatewayOffline, lowBattery } from './evaluators.js';

export function createRulesEngine({ db, bus, clock, settings, devices }) {
  const q = {
    rule: db.prepare('SELECT * FROM alert_rules WHERE rule_key = ?'),
    getState: db.prepare('SELECT state FROM rule_state WHERE rule_key = ? AND target_kind = ? AND target_id = ?'),
    putState: db.prepare(`INSERT INTO rule_state(rule_key, target_kind, target_id, state) VALUES (?, ?, ?, ?)
      ON CONFLICT(rule_key, target_kind, target_id) DO UPDATE SET state = excluded.state`),
    minuteAvg: db.prepare('SELECT avg FROM readings_1m WHERE sensor_id = ? AND ts_min = ?'),
    lastRaw: db.prepare('SELECT ts, battery FROM readings_raw WHERE sensor_id = ? ORDER BY ts DESC LIMIT 1'),
    lastBattery: db.prepare('SELECT battery FROM readings_raw WHERE sensor_id = ? AND battery IS NOT NULL ORDER BY ts DESC LIMIT 1'),
    gateway: db.prepare('SELECT * FROM gateways WHERE id = ?'),
  };
  const unsubs = [];

  function loadRule(key) {
    const row = q.rule.get(key);
    if (!row || !row.enabled) return null;
    return { params: JSON.parse(row.params) };
  }

  // Runs one evaluator, persists its state and emits rule.signal when it produced a signal.
  function apply(ruleKey, targetKind, targetId, evaluator, input, params, ctx, detail = {}) {
    const prevRow = q.getState.get(ruleKey, targetKind, targetId);
    const prev = prevRow ? JSON.parse(prevRow.state) : null;
    const out = evaluator(prev, input, params, ctx);
    q.putState.run(ruleKey, targetKind, targetId, JSON.stringify(out.state));
    if (out.signal) {
      bus.emit('rule.signal', { ruleKey, targetKind, targetId, signal: out.signal, value: out.value ?? null, detail });
    }
  }

  function evaluateGateway(gw, now) {
    const rule = loadRule('gateway_offline');
    if (!rule) return;
    apply('gateway_offline', 'gateway', gw.id, gatewayOffline,
      { online: gw.online === 1, lastSeen: gw.last_seen, now }, rule.params, {}, { topic: gw.topic });
  }

  function evaluateMinute(tsMin) {
    const now = clock.now();
    const ctx = { tempMin: settings.get('temp_min'), tempMax: settings.get('temp_max') };
    const rules = {
      temp: loadRule('temp_out_of_range'),
      offline: loadRule('sensor_offline'),
      battery: loadRule('low_battery'),
    };
    for (const sensor of devices.listSensors({ state: 'active' })) {
      const detail = { roomId: sensor.room_id };
      if (rules.temp) {
        const row = q.minuteAvg.get(sensor.id, tsMin);
        apply('temp_out_of_range', 'sensor', sensor.id, tempOutOfRange, { avg: row ? row.avg : null }, rules.temp.params, ctx, detail);
      }
      const last = q.lastRaw.get(sensor.id);
      if (rules.offline) {
        apply('sensor_offline', 'sensor', sensor.id, sensorOffline, { lastTs: last ? last.ts : null, now }, rules.offline.params, ctx, detail);
      }
      if (rules.battery) {
        const b = q.lastBattery.get(sensor.id);
        apply('low_battery', 'sensor', sensor.id, lowBattery, { battery: b ? b.battery : null }, rules.battery.params, ctx, detail);
      }
    }
    for (const gw of devices.listGateways()) evaluateGateway(gw, now);
  }

  return {
    evaluateMinute,
    apply,
    loadRule,
    start() {
      unsubs.push(bus.on('minute.closed', ({ tsMin }) => evaluateMinute(tsMin)));
      unsubs.push(bus.on('gateway.status', ({ gatewayId }) => {
        const gw = q.gateway.get(gatewayId);
        if (gw) evaluateGateway(gw, clock.now());
      }));
    },
    stop() {
      while (unsubs.length) unsubs.pop()();
    },
  };
}
