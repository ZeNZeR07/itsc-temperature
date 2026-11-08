import { test, expect } from 'vitest';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { createEventBus } from '../../../src/core/eventBus.js';
import { createFakeClock } from '../../../src/core/clock.js';
import { createSettingsRepo } from '../../../src/modules/settings/repo.js';
import { createDevicesRepo } from '../../../src/modules/devices/repo.js';
import { createRulesEngine } from '../../../src/modules/rules/engine.js';
import { tempOutOfRange, sensorOffline, gatewayOffline, lowBattery } from '../../../src/modules/rules/evaluators.js';

const ctx = { tempMin: 18, tempMax: 26 };
const T = { consecutive_min: 3 };

function run(fn, inputs, params, c = ctx) {
  let state = null;
  return inputs.map((i) => {
    const r = fn(state, i, params, c);
    state = r.state;
    return r.signal;
  });
}

test('tempOutOfRange triggers after 3 consecutive minutes and clears after 3 in range', () => {
  const sig = run(tempOutOfRange, [27, 27, 27, 27, 24, 24, 24].map((avg) => ({ avg })), T);
  expect(sig).toEqual([null, null, 'trigger', 'trigger', null, null, 'clear']);
});

test('tempOutOfRange: a single in-range blip resets the out counter; null avg changes nothing', () => {
  expect(run(tempOutOfRange, [27, 27, 24, 27, 27, null, 27].map((avg) => ({ avg })), T))
    .toEqual([null, null, null, null, null, null, 'trigger']);
});

test('tempOutOfRange honours thresholds from ctx, boundaries are in range', () => {
  expect(run(tempOutOfRange, [26, 26, 26].map((avg) => ({ avg })), T)).toEqual([null, null, null]);
  expect(run(tempOutOfRange, [27, 27, 27].map((avg) => ({ avg })), T, { tempMin: 18, tempMax: 28 })).toEqual([null, null, null]);
});

test('sensorOffline', () => {
  const p = { after_s: 180 };
  const r = (lastTs, now, prev = null) => sensorOffline(prev, { lastTs, now }, p);
  expect(r(1000, 1000 + 180000).signal).toBeNull();
  const off = r(1000, 1000 + 180001);
  expect(off.signal).toBe('trigger');
  expect(r(null, 5).signal).toBe('trigger');
  expect(r(300000, 301000, off.state).signal).toBe('clear');
});

test('gatewayOffline: LWT offline triggers immediately, silence over after_s triggers, online clears', () => {
  const p = { after_s: 180 };
  const a = gatewayOffline(null, { online: false, lastSeen: 1000, now: 1001 }, p);
  expect(a.signal).toBe('trigger');
  expect(gatewayOffline(null, { online: true, lastSeen: 0, now: 181000 }, p).signal).toBe('trigger');
  expect(gatewayOffline(a.state, { online: true, lastSeen: 2000, now: 3000 }, p).signal).toBe('clear');
  expect(gatewayOffline(null, { online: true, lastSeen: 2000, now: 3000 }, p).signal).toBeNull();
});

test('lowBattery has hysteresis 20 -> 25', () => {
  const p = { below_pct: 20, clear_pct: 25 };
  expect(run(lowBattery, [90, 19, 22, 24, 25, 30].map((battery) => ({ battery })), p))
    .toEqual([null, 'trigger', 'trigger', 'trigger', 'clear', null]);
  expect(run(lowBattery, [{ battery: null }], p)).toEqual([null]);
});

function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const bus = createEventBus();
  const clock = createFakeClock(Date.UTC(2026, 10, 3, 3, 0, 0));
  const settings = createSettingsRepo(db);
  const devices = createDevicesRepo(db, { clock });
  const gw = devices.touchGateway('gw1');
  const s = devices.ensureSensor({ mac: 'a4c1384167e1', gatewayId: gw.id, label: 'S1' });
  devices.updateSensor(s.id, { roomId: 1, state: 'active' });
  const signals = [];
  bus.on('rule.signal', (p) => signals.push(p));
  const mk = () => createRulesEngine({ db, bus, clock, settings, devices });
  const addMinute = (tsMin, avg) => db.prepare('INSERT OR REPLACE INTO readings_1m(ts_min, sensor_id, avg, min, max, samples) VALUES (?,?,?,?,?,1)').run(tsMin, s.id, avg, avg, avg);
  const addRaw = (ts, battery = 80) => db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp, battery) VALUES (?,?,?,?,?)').run(ts, s.id, 24, 24, battery);
  return { db, bus, clock, devices, gw, s, signals, mk, addMinute, addRaw };
}

test('engine emits temp_out_of_range trigger after 3 minutes, only for active sensors', () => {
  const e = setup();
  const eng = e.mk();
  const base = e.clock.now();
  e.addRaw(base);
  for (let i = 0; i < 3; i++) { e.addMinute(base + i * 60000, 28); eng.evaluateMinute(base + i * 60000); }
  const t = e.signals.filter((x) => x.ruleKey === 'temp_out_of_range');
  expect(t).toHaveLength(1);
  expect(t[0]).toMatchObject({ targetKind: 'sensor', targetId: e.s.id, signal: 'trigger', value: 28 });
});

test('disabled rule emits nothing', () => {
  const e = setup();
  e.db.prepare("UPDATE alert_rules SET enabled = 0 WHERE rule_key IN ('temp_out_of_range','sensor_offline','low_battery','gateway_offline')").run();
  const eng = e.mk();
  const base = e.clock.now();
  for (let i = 0; i < 5; i++) { e.addMinute(base + i * 60000, 30); eng.evaluateMinute(base + i * 60000); }
  expect(e.signals).toHaveLength(0);
});

test('unassigned sensors are not evaluated', () => {
  const e = setup();
  e.devices.updateSensor(e.s.id, { state: 'disabled' });
  const eng = e.mk();
  eng.evaluateMinute(e.clock.now());
  expect(e.signals.filter((x) => x.targetKind === 'sensor')).toHaveLength(0);
});

test('sensors still pointing at an archived centre are not evaluated', () => {
  const e = setup();
  e.db.prepare('UPDATE rooms SET archived_at = 1 WHERE id = 1').run();
  const eng = e.mk();
  const base = e.clock.now();
  e.addRaw(base);
  for (let i = 0; i < 5; i++) { e.addMinute(base + i * 60000, 30); eng.evaluateMinute(base + i * 60000); }
  expect(e.signals.filter((x) => x.targetKind === 'sensor')).toHaveLength(0);
});

test('counters survive an engine restart (Review Focus 2)', () => {
  const e = setup();
  const base = e.clock.now();
  const first = e.mk();
  e.addMinute(base, 28); first.evaluateMinute(base);
  e.addMinute(base + 60000, 28); first.evaluateMinute(base + 60000);
  expect(e.signals.filter((x) => x.ruleKey === 'temp_out_of_range')).toHaveLength(0);
  const second = e.mk(); // new instance, same db
  e.addMinute(base + 120000, 28); second.evaluateMinute(base + 120000);
  expect(e.signals.filter((x) => x.ruleKey === 'temp_out_of_range' && x.signal === 'trigger')).toHaveLength(1);
});

test('low battery and sensor offline come from the latest raw row', () => {
  const e = setup();
  const eng = e.mk();
  e.addRaw(e.clock.now() - 400000, 12);
  eng.evaluateMinute(e.clock.now());
  const keys = e.signals.map((x) => `${x.ruleKey}:${x.signal}`);
  expect(keys).toContain('low_battery:trigger');
  expect(keys).toContain('sensor_offline:trigger');
});

test('gateway.status event evaluates gateway_offline immediately', () => {
  const e = setup();
  const eng = e.mk();
  eng.start();
  e.devices.setGatewayOnline('gw1', false);
  e.bus.emit('gateway.status', { gatewayId: e.gw.id, topic: 'gw1', online: false });
  expect(e.signals.at(-1)).toMatchObject({ ruleKey: 'gateway_offline', targetKind: 'gateway', signal: 'trigger' });
  e.devices.setGatewayOnline('gw1', true);
  e.bus.emit('gateway.status', { gatewayId: e.gw.id, topic: 'gw1', online: true });
  expect(e.signals.at(-1)).toMatchObject({ ruleKey: 'gateway_offline', signal: 'clear' });
  eng.stop();
});

test('minute.closed drives evaluateMinute once started', () => {
  const e = setup();
  const eng = e.mk();
  eng.start();
  e.bus.emit('minute.closed', { tsMin: e.clock.now() });
  expect(e.signals.some((x) => x.ruleKey === 'sensor_offline')).toBe(true);
  eng.stop();
});

test('deleted gateways are not evaluated for gateway_offline', () => {
  const e = setup();
  const eng = e.mk();
  e.db.prepare('UPDATE gateways SET deleted_at = 1 WHERE id = ?').run(e.gw.id);
  eng.evaluateMinute(e.clock.now());
  expect(e.signals.filter((x) => x.targetKind === 'gateway')).toHaveLength(0);
});

test('deleted sensors are not evaluated', () => {
  const e = setup();
  e.db.prepare("UPDATE sensors SET deleted_at = 1, state = 'active' WHERE id = ?").run(e.s.id);
  const eng = e.mk();
  eng.evaluateMinute(e.clock.now());
  expect(e.signals.filter((x) => x.targetKind === 'sensor')).toHaveLength(0);
});

test('a gateway the admin added but that never connected is not evaluated for gateway_offline', () => {
  const e = setup();
  const eng = e.mk();
  e.devices.createGateway({ topic: 'gw_new' });
  eng.evaluateMinute(e.clock.now());
  const ids = e.signals.filter((x) => x.targetKind === 'gateway').map((x) => x.detail?.topic);
  expect(ids).not.toContain('gw_new');
});
