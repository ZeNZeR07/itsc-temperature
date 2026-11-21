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

test('gatewayOffline (grace 0): LWT offline triggers immediately, silence over after_s triggers, online clears', () => {
  const p = { after_s: 180, grace_s: 0 };
  const a = gatewayOffline(null, { online: false, lastSeen: 1000, now: 1001 }, p);
  expect(a.signal).toBe('trigger');
  expect(gatewayOffline(null, { online: true, lastSeen: 0, now: 181000 }, p).signal).toBe('trigger');
  expect(gatewayOffline(a.state, { online: true, lastSeen: 2000, now: 3000 }, p).signal).toBe('clear');
  expect(gatewayOffline(null, { online: true, lastSeen: 2000, now: 3000 }, p).signal).toBeNull();
});

test('t21 gatewayOffline: offline shorter than grace_s never signals; a blip resets the clock', () => {
  const p = { after_s: 180, grace_s: 120 };
  let st = null;
  const step = (online, now) => { const r = gatewayOffline(st, { online, lastSeen: now, now }, p); st = r.state; return r; };
  expect(step(false, 0).signal).toBeNull();
  expect(step(false, 60000).signal).toBeNull();
  expect(step(true, 90000).signal).toBeNull(); // back before the grace ended: nothing, not even a clear
  expect(step(false, 100000).signal).toBeNull();
  expect(step(false, 219000).signal).toBeNull(); // only 119 s since the NEW drop
  const t = step(false, 220000);
  expect(t.signal).toBe('trigger');
  expect(t.value).toBe(120);
  expect(t.detail).toEqual({ offlineSince: 100000 });
  expect(step(false, 300000).signal).toBe('trigger'); // keeps signalling (the service de-duplicates)
  const c = step(true, 400000);
  expect(c.signal).toBe('clear');
  expect(c.value).toBe(300);
  expect(c.detail).toEqual({ offlineSince: 100000 });
  expect(step(true, 460000).signal).toBeNull();
});

test('t21 gatewayOffline: silence without an LWT counts from the last message', () => {
  const p = { after_s: 180, grace_s: 120 };
  const r = gatewayOffline(null, { online: true, lastSeen: 0, now: 181000 }, p);
  expect(r.signal).toBe('trigger'); // silent since 0 s, already > 120 s
  expect(r.detail).toEqual({ offlineSince: 0 });
  expect(gatewayOffline(null, { online: true, lastSeen: 100000, now: 281000 }, p).signal).toBe('trigger'); // silent 181 s
  expect(gatewayOffline(null, { online: true, lastSeen: 100000, now: 200000 }, p).signal).toBeNull(); // 100 s: not stale yet
});

test('t21 sensorOffline reports when the silence started', () => {
  const p = { after_s: 180 };
  const r = sensorOffline(null, { lastTs: 1000, now: 1000 + 200000 }, p);
  expect(r).toMatchObject({ signal: 'trigger', value: 200, detail: { offlineSince: 1000 } });
  const c = sensorOffline(r.state, { lastTs: 300000, now: 301000 }, p);
  expect(c).toMatchObject({ signal: 'clear', detail: { offlineSince: 1000 } });
});

const MIN = 60000;
// The engine waits one grace period (after_s = 3 min) after it starts before it opens any offline incident.
const WARM = 4 * MIN;
test('g4 sensorOffline: a sensor that never reported waits never_grace_min after added_at (default 60), then triggers "never reported"', () => {
  const p = { after_s: 180, never_grace_min: 60 };
  const addedAt = 1_000_000;
  const r = (now, prev = null, params = p) => sensorOffline(prev, { lastTs: null, now, addedAt }, params);
  expect(r(addedAt + 10 * MIN).signal).toBeNull(); // long past after_s, still inside the grace
  expect(r(addedAt + 60 * MIN).signal).toBeNull(); // boundary is not over yet
  const t = r(addedAt + 61 * MIN);
  expect(t).toMatchObject({ signal: 'trigger', value: 61 * 60, detail: { offlineSince: addedAt, neverReported: true } });
  expect(r(addedAt + 70 * MIN, t.state)).toMatchObject({ signal: 'trigger', detail: { offlineSince: addedAt, neverReported: true } });
  // it finally talks: the incident clears
  const c = sensorOffline(t.state, { lastTs: addedAt + 80 * MIN, now: addedAt + 80 * MIN + 1000, addedAt }, p);
  expect(c).toMatchObject({ signal: 'clear', detail: { offlineSince: addedAt } });
});

test('g4 sensorOffline: never_grace_min comes from the params (missing = 60, 0 = as soon as added_at has passed)', () => {
  const addedAt = 5_000_000;
  expect(sensorOffline(null, { lastTs: null, now: addedAt + 30 * MIN, addedAt }, { after_s: 180 }).signal).toBeNull();
  expect(sensorOffline(null, { lastTs: null, now: addedAt + 30 * MIN, addedAt }, { after_s: 180, never_grace_min: 20 }).signal).toBe('trigger');
  expect(sensorOffline(null, { lastTs: null, now: addedAt + 1000, addedAt }, { after_s: 180, never_grace_min: 0 }).signal).toBe('trigger');
});

test('g4 sensorOffline: a sensor that reported before is not affected by the never-reported grace', () => {
  const p = { after_s: 180, never_grace_min: 60 };
  const r = sensorOffline(null, { lastTs: 1000, now: 1000 + 200000, addedAt: 1000 - 5 * MIN }, p);
  expect(r).toMatchObject({ signal: 'trigger', value: 200, detail: { offlineSince: 1000 } });
  expect(r.detail.neverReported).toBeUndefined();
});

test('g4 sensorOffline: unknown added_at (old row) = already past the grace', () => {
  expect(sensorOffline(null, { lastTs: null, now: 9_000_000, addedAt: null }, { after_s: 180, never_grace_min: 60 }).signal).toBe('trigger');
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
  // the gateway has just talked (a stale gateway suppresses its sensors' offline incidents, see g1)
  const gwAlive = () => devices.touchGateway('gw1');
  return { db, bus, clock, devices, gw, s, signals, mk, addMinute, addRaw, gwAlive };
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

test('low battery and sensor offline come from the latest raw row', async () => {
  const e = setup();
  const eng = e.mk();
  await e.clock.advance(4 * 60000); // past the start-up grace
  e.gwAlive();
  e.addRaw(e.clock.now() - 400000, 12);
  eng.evaluateMinute(e.clock.now());
  const keys = e.signals.map((x) => `${x.ruleKey}:${x.signal}`);
  expect(keys).toContain('low_battery:trigger');
  expect(keys).toContain('sensor_offline:trigger');
});

test('t21 gateway.status: an LWT Offline signals only after grace_s (timer), Online before that signals nothing', async () => {
  const e = setup();
  const eng = e.mk();
  eng.start();
  await e.clock.advance(4 * 60000); // past the start-up grace
  const gwSignals = () => e.signals.filter((x) => x.ruleKey === 'gateway_offline');
  const lwt = (online) => { e.devices.touchGateway('gw1'); e.devices.setGatewayOnline('gw1', online); e.bus.emit('gateway.status', { gatewayId: e.gw.id, topic: 'gw1', online }); };
  lwt(false);
  expect(gwSignals()).toHaveLength(0);
  await e.clock.advance(119000);
  expect(gwSignals()).toHaveLength(0);
  await e.clock.advance(1500); // grace_s = 120 s elapsed: no minute tick needed
  expect(gwSignals().at(-1)).toMatchObject({ targetKind: 'gateway', targetId: e.gw.id, signal: 'trigger', value: 120, detail: { topic: 'gw1', offlineSince: expect.any(Number) } });
  await e.clock.advance(60000);
  lwt(true);
  expect(gwSignals().at(-1)).toMatchObject({ signal: 'clear' });
  expect(gwSignals().at(-1).value).toBeGreaterThanOrEqual(180);
  eng.stop();
});

test('t21 a gateway flapping every second for 10 minutes never signals (even with minute ticks)', async () => {
  const e = setup();
  const eng = e.mk();
  eng.start();
  const lwt = (online) => { e.devices.touchGateway('gw1'); e.devices.setGatewayOnline('gw1', online); e.bus.emit('gateway.status', { gatewayId: e.gw.id, topic: 'gw1', online }); };
  e.clock.setInterval(() => eng.evaluateMinute(e.clock.now()), 60000);
  for (let i = 0; i < 600; i++) {
    lwt(i % 2 === 1);
    await e.clock.advance(1000);
  }
  lwt(true);
  await e.clock.advance(100000);
  expect(e.signals.filter((x) => x.ruleKey === 'gateway_offline')).toHaveLength(0);
  eng.stop();
});

test('minute.closed drives evaluateMinute once started', async () => {
  const e = setup();
  const eng = e.mk();
  eng.start();
  await e.clock.advance(4 * 60000); // past the start-up grace
  e.gwAlive();
  e.addRaw(e.clock.now() - 400000);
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

test('g4 engine: a sensor added minutes ago with no data opens nothing; after the grace it triggers with neverReported', async () => {
  const e = setup();
  const eng = e.mk();
  const offline = () => e.signals.filter((x) => x.ruleKey === 'sensor_offline');
  eng.evaluateMinute(e.clock.now());
  expect(offline()).toHaveLength(0);
  await e.clock.advance(59 * MIN);
  e.gwAlive();
  eng.evaluateMinute(e.clock.now());
  expect(offline()).toHaveLength(0);
  await e.clock.advance(2 * MIN); // 61 min after added_at
  e.gwAlive();
  eng.evaluateMinute(e.clock.now());
  expect(offline().at(-1)).toMatchObject({ targetId: e.s.id, signal: 'trigger', detail: { neverReported: true, offlineSince: e.s.added_at } });
});

test('g4 engine: the grace is the sensor_offline rule param never_grace_min', async () => {
  const e = setup();
  e.db.prepare("UPDATE alert_rules SET params = json_set(params, '$.never_grace_min', 10) WHERE rule_key = 'sensor_offline'").run();
  const eng = e.mk();
  await e.clock.advance(11 * MIN);
  e.gwAlive();
  eng.evaluateMinute(e.clock.now());
  expect(e.signals.some((x) => x.ruleKey === 'sensor_offline' && x.signal === 'trigger')).toBe(true);
});

test('g4 engine: raw data purged after 30 days does not turn a sensor back into "never reported" (readings_1m / sensor_gateways still prove it reported)', async () => {
  const e = setup();
  const eng = e.mk();
  const offline = () => e.signals.filter((x) => x.ruleKey === 'sensor_offline');
  const base = e.clock.now();
  e.addMinute(base - 40 * 86400000, 24); // only the 1-minute history is left
  await e.clock.advance(4 * MIN);
  e.gwAlive();
  eng.evaluateMinute(e.clock.now());
  expect(offline().at(-1)).toMatchObject({ targetId: e.s.id, signal: 'trigger' });
  expect(offline().at(-1).detail.neverReported).toBeUndefined();
  // the default centre opens 08:00 (01:00 UTC): the silence is counted from today's opening, not from 40 days ago
  expect(offline().at(-1).detail.offlineSince).toBe(Date.UTC(2026, 10, 3, 1, 0, 0));
});

test('g4 engine: a gateway link (sensor_gateways.last_seen) alone also counts as "has reported"', async () => {
  const e = setup();
  const eng = e.mk();
  const base = e.clock.now();
  e.db.prepare('INSERT OR REPLACE INTO sensor_gateways(sensor_id, gateway_id, rssi, last_seen) VALUES (?,?,?,?)').run(e.s.id, e.gw.id, -60, base - 40 * 86400000);
  await e.clock.advance(4 * MIN);
  e.gwAlive();
  eng.evaluateMinute(e.clock.now());
  const last = e.signals.filter((x) => x.ruleKey === 'sensor_offline').at(-1);
  expect(last).toMatchObject({ targetId: e.s.id, signal: 'trigger' });
  expect(last.detail.neverReported).toBeUndefined();
});

// b8-temp-hours: the temperature rule is checked only while the centre is open
test('b8 tempOutOfRange closed: nothing opens, counters reset, so closed minutes never add to opening minutes', () => {
  let st = null;
  const feed = (avg, closed) => { const r = tempOutOfRange(st, { avg, closed }, T, ctx); st = r.state; return r.signal; };
  expect([28, 28, 28, 28].map((a) => feed(a, true))).toEqual([null, null, null, null]);
  expect([28, 28, 28].map((a) => feed(a, false))).toEqual([null, null, 'trigger']); // needs the full 3 open minutes
});

test('b8 tempOutOfRange closed: an incident already open may still clear, never triggers (= no reminder trigger) while closed', () => {
  let st = null;
  const feed = (avg, closed) => { const r = tempOutOfRange(st, { avg, closed }, T, ctx); st = r.state; return r.signal; };
  expect([28, 28, 28].map((a) => feed(a, false))).toEqual([null, null, 'trigger']);
  expect([28, 28].map((a) => feed(a, true))).toEqual([null, null]);
  expect([24, 24, 24].map((a) => feed(a, true))).toEqual([null, null, 'clear']);
});
