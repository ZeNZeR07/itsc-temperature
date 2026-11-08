import { test, expect } from 'vitest';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { createEventBus } from '../../../src/core/eventBus.js';
import { createFakeClock } from '../../../src/core/clock.js';
import { createSettingsRepo } from '../../../src/modules/settings/repo.js';
import { createDevicesRepo } from '../../../src/modules/devices/repo.js';
import { createRulesEngine } from '../../../src/modules/rules/engine.js';
import { acZoneHotter, acBaselineDev, acSlowCooldown } from '../../../src/modules/rules/acEvaluators.js';

const MIN = 60000;
const DAY = 86400000;
const TUE_10_BKK = Date.UTC(2026, 10, 3, 3, 0); // Tuesday 10:00 Asia/Bangkok
const A = { delta_c: 1.5, duration_min: 30, clear_delta_c: 1.0, clear_min: 10, min_confidence: 0.3 };
const B = { delta_c: 2.0, duration_min: 30, baseline_days: 7, window_min: 15, min_days: 3, clear_delta_c: 1.0, clear_min: 10, min_confidence: 0.3 };
const C = { after_open_min: 60, min_confidence: 0.3 };

function runSeq(fn, inputs, params) {
  let state = null;
  return inputs.map((i) => { const r = fn(state, i, params); state = r.state; return r.signal; });
}

test('evaluator A: 1.6 for 30 min triggers on the 30th minute, 10 min below 1.0 clears', () => {
  const hot = Array.from({ length: 30 }, () => ({ est: 25.6, confidence: 0.8, othersMedian: 24, withinOpenHours: true }));
  const cool = Array.from({ length: 10 }, () => ({ est: 24.5, confidence: 0.8, othersMedian: 24, withinOpenHours: true }));
  const sig = runSeq(acZoneHotter, [...hot, ...cool], A);
  expect(sig.slice(0, 29).every((s) => s === null)).toBe(true);
  expect(sig[29]).toBe('trigger');
  expect(sig.slice(30, 39).every((s) => s === 'trigger')).toBe(true);
  expect(sig[39]).toBe('clear');
});

test('evaluator A: outside open hours, low confidence or no peers are not evaluated', () => {
  const mk = (over) => Array.from({ length: 40 }, () => ({ est: 26, confidence: 0.8, othersMedian: 24, withinOpenHours: true, ...over }));
  for (const over of [{ withinOpenHours: false }, { confidence: 0.2 }, { othersMedian: null }]) {
    expect(runSeq(acZoneHotter, mk(over), A).every((s) => s === null)).toBe(true);
  }
});

test('evaluator B needs min_days of baseline data', () => {
  const mk = (days) => Array.from({ length: 30 }, () => ({ est: 26.5, baseline: 24, baselineDays: days, confidence: 0.9 }));
  expect(runSeq(acBaselineDev, mk(2), B).every((s) => s === null)).toBe(true);
  expect(runSeq(acBaselineDev, mk(3), B).at(-1)).toBe('trigger');
});

test('evaluator C evaluates once at open+60 and clears when est <= temp_max', () => {
  const base = { othersMedian: 25, tempMax: 26, date: '2026-11-03' };
  const r1 = acSlowCooldown(null, { ...base, est: 27.5, minutesSinceOpen: 60 }, C);
  expect(r1.signal).toBe('trigger');
  expect(acSlowCooldown(null, { ...base, est: 27.5, minutesSinceOpen: 59 }, C).signal).toBeNull();
  expect(acSlowCooldown(r1.state, { ...base, est: 27, minutesSinceOpen: 70 }, C).signal).toBe('trigger');
  expect(acSlowCooldown(r1.state, { ...base, est: 25.9, minutesSinceOpen: 75 }, C).signal).toBe('clear');
  // others also hot -> not an AC fault
  expect(acSlowCooldown(null, { ...base, othersMedian: 27, est: 27.5, minutesSinceOpen: 60 }, C).signal).toBeNull();
  // already evaluated today
  const done = acSlowCooldown(null, { ...base, est: 25, minutesSinceOpen: 60 }, C);
  expect(acSlowCooldown(done.state, { ...base, est: 27.5, minutesSinceOpen: 60 }, C).signal).toBeNull();
});

function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const bus = createEventBus();
  const clock = createFakeClock(TUE_10_BKK);
  const settings = createSettingsRepo(db);
  const devices = createDevicesRepo(db, { clock });
  const eng = createRulesEngine({ db, bus, clock, settings, devices });
  const acs = devices.listAcUnits(1);
  const signals = [];
  bus.on('rule.signal', (p) => signals.push(p));
  const ins = db.prepare('INSERT OR REPLACE INTO ac_estimates_1m(ts_min, ac_id, est_temp, confidence) VALUES (?,?,?,?)');
  // temps: array of 4 numbers (null = no estimate for that AC)
  const feed = (tsMin, temps, conf = 0.8) => {
    temps.forEach((t, i) => { if (t !== null) ins.run(tsMin, acs[i].id, t, conf); });
    eng.evaluateEstimates({ roomId: 1, tsMin });
  };
  const only = (key) => signals.filter((s) => s.ruleKey === key);
  return { db, acs, eng, signals, feed, only, ins, devices };
}

test('engine A: one AC 1.6 hotter for 30 min in open hours -> single ac trigger; none outside hours', () => {
  const e = setup();
  for (let i = 0; i < 29; i++) e.feed(TUE_10_BKK + i * MIN, [24, 25.6, 24, 24]);
  expect(e.only('ac_zone_hotter')).toHaveLength(0);
  e.feed(TUE_10_BKK + 29 * MIN, [24, 25.6, 24, 24]);
  expect(e.only('ac_zone_hotter')).toEqual([
    expect.objectContaining({ targetKind: 'ac', targetId: e.acs[1].id, signal: 'trigger', value: 25.6, detail: expect.objectContaining({ codes: 'AC-2', confidence: 0.8 }) }),
  ]);

  const night = setup();
  const t0 = Date.UTC(2026, 10, 3, 14, 0); // 21:00 Bangkok, closed
  for (let i = 0; i < 40; i++) night.feed(t0 + i * MIN, [24, 25.6, 24, 24]);
  expect(night.only('ac_zone_hotter')).toHaveLength(0);
});

test('engine A: AC-2 and AC-3 together become one ac_zone incident target "AC-2–AC-3"', () => {
  const e = setup();
  for (let i = 0; i < 30; i++) e.feed(TUE_10_BKK + i * MIN, [24, 25.6, 25.6, 24]);
  const t = e.only('ac_zone_hotter');
  expect(t).toHaveLength(1);
  expect(t[0]).toMatchObject({ targetKind: 'ac_zone', targetId: e.acs[1].id, signal: 'trigger' });
  expect(t[0].detail).toMatchObject({ codes: 'AC-2–AC-3', acIds: [e.acs[1].id, e.acs[2].id], roomId: 1 });
});

test('engine A: clears after 10 minutes below 1.0 and group changes clear the old target', () => {
  const e = setup();
  for (let i = 0; i < 30; i++) e.feed(TUE_10_BKK + i * MIN, [24, 25.6, 24, 24]);
  for (let i = 30; i < 40; i++) e.feed(TUE_10_BKK + i * MIN, [24, 24.2, 24, 24]);
  const last = e.only('ac_zone_hotter').at(-1);
  expect(last).toMatchObject({ signal: 'clear', targetKind: 'ac', targetId: e.acs[1].id });

  // AC-2 incident first, then AC-3 joins -> ac:AC-2 cleared and ac_zone raised
  const g = setup();
  for (let i = 0; i < 30; i++) g.feed(TUE_10_BKK + i * MIN, [24, 25.6, 24, 24]);
  for (let i = 30; i < 60; i++) g.feed(TUE_10_BKK + i * MIN, [24, 25.6, 25.6, 24]);
  const sigs = g.only('ac_zone_hotter');
  expect(sigs.some((s) => s.signal === 'clear' && s.targetKind === 'ac' && s.targetId === g.acs[1].id)).toBe(true);
  expect(sigs.at(-1)).toMatchObject({ signal: 'trigger', targetKind: 'ac_zone' });
});

test('engine A: confidence below min_confidence is not evaluated', () => {
  const e = setup();
  for (let i = 0; i < 40; i++) e.feed(TUE_10_BKK + i * MIN, [24, 26, 24, 24], 0.2);
  expect(e.only('ac_zone_hotter')).toHaveLength(0);
});

test('engine B: 2 days of history is not enough, 3 days triggers after 30 minutes', () => {
  const run = (days) => {
    const e = setup();
    for (let i = 0; i < 30; i++) {
      const ts = TUE_10_BKK + i * MIN;
      for (let d = 1; d <= days; d++) e.ins.run(ts - d * DAY, e.acs[0].id, 24, 0.9);
      e.feed(ts, [26.5, 24, 24, 24], 0.9);
    }
    return e.only('ac_baseline_dev');
  };
  expect(run(2)).toHaveLength(0);
  const t = run(3);
  expect(t).toHaveLength(1);
  expect(t[0]).toMatchObject({ targetKind: 'ac', signal: 'trigger' });
});

test('engine C: at 09:00 (open 08:00) est 27.5 vs others 25 triggers', () => {
  const e = setup();
  const nine = Date.UTC(2026, 10, 3, 2, 0);
  e.feed(nine, [25, 25, 27.5, 25]);
  expect(e.only('ac_slow_cooldown')).toEqual([
    expect.objectContaining({ targetKind: 'ac', targetId: e.acs[2].id, signal: 'trigger', value: 27.5 }),
  ]);
  const other = setup();
  other.feed(nine + MIN, [25, 25, 27.5, 25]); // 09:01 -> not the evaluation minute
  expect(other.only('ac_slow_cooldown')).toHaveLength(0);
});

test('no estimates for the room -> no signals and no state changes (Review Focus 4)', () => {
  const e = setup();
  e.eng.evaluateEstimates({ roomId: 1, tsMin: TUE_10_BKK });
  expect(e.signals).toHaveLength(0);
  expect(e.db.prepare("SELECT COUNT(*) c FROM rule_state WHERE target_kind IN ('ac','room')").get().c).toBe(0);
});

test('disabled AC rules emit nothing', () => {
  const e = setup();
  e.db.prepare("UPDATE alert_rules SET enabled = 0 WHERE rule_key LIKE 'ac_%'").run();
  for (let i = 0; i < 40; i++) e.feed(TUE_10_BKK + i * MIN, [24, 27, 24, 24]);
  expect(e.signals).toHaveLength(0);
});

// Per-weekday opening hours (room_hours, migration 004). 2026-11-07 is a Saturday, 2026-11-08 a Sunday.
const SAT = (hh, mm = 0) => Date.UTC(2026, 10, 7, hh - 7, mm);
const SUN_10_BKK = Date.UTC(2026, 10, 8, 3, 0);
function withSaturday(e) {
  e.devices.setRoomHours(1, [
    ...[1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_time: '08:00', close_time: '20:00' })),
    { weekday: 6, open_time: '09:00', close_time: '13:00' },
  ]);
  return e;
}

test('hours: weekday 08:00-20:00 - rule A runs at 19:00, not at 20:00 (closing time)', () => {
  const e = setup();
  const t19 = Date.UTC(2026, 10, 3, 12, 0); // Tue 19:00
  for (let i = 0; i < 30; i++) e.feed(t19 + i * MIN, [24, 25.6, 24, 24]);
  expect(e.only('ac_zone_hotter')).toHaveLength(1);
  const late = setup();
  const t20 = Date.UTC(2026, 10, 3, 13, 0); // Tue 20:00 = closing time
  for (let i = 0; i < 40; i++) late.feed(t20 + i * MIN, [24, 25.6, 24, 24]);
  expect(late.only('ac_zone_hotter')).toHaveLength(0);
});

test('hours: Saturday 09:00-13:00 - A runs inside, not after 13:00; C evaluates at 10:00 (open + 60)', () => {
  const a = withSaturday(setup());
  for (let i = 0; i < 30; i++) a.feed(SAT(10) + i * MIN, [24, 25.6, 24, 24]);
  expect(a.only('ac_zone_hotter')).toHaveLength(1);

  const after = withSaturday(setup());
  for (let i = 0; i < 40; i++) after.feed(SAT(13) + i * MIN, [24, 25.6, 24, 24]);
  expect(after.only('ac_zone_hotter')).toHaveLength(0);

  const c = withSaturday(setup());
  c.feed(SAT(9), [25, 25, 27.5, 25]); // 09:00 is the opening minute on Saturday, not open + 60
  expect(c.only('ac_slow_cooldown')).toHaveLength(0);
  c.feed(SAT(10), [25, 25, 27.5, 25]);
  expect(c.only('ac_slow_cooldown')).toEqual([expect.objectContaining({ targetId: c.acs[2].id, signal: 'trigger' })]);
});

test('hours: a closed Sunday runs neither A nor C', () => {
  const e = withSaturday(setup());
  for (let i = 0; i < 40; i++) e.feed(SUN_10_BKK + i * MIN, [24, 25.6, 24, 24]);
  expect(e.only('ac_zone_hotter')).toHaveLength(0);
  const c = withSaturday(setup());
  c.feed(Date.UTC(2026, 10, 8, 2, 0), [25, 25, 27.5, 25]); // Sun 09:00
  expect(c.only('ac_slow_cooldown')).toHaveLength(0);
});

test('archived centre: AC rules are not evaluated and emit nothing', () => {
  const e = setup();
  e.devices.markRoomArchived(1, 1);
  for (let i = 0; i < 40; i++) e.feed(TUE_10_BKK + i * MIN, [24, 26, 24, 24]);
  expect(e.signals).toEqual([]);
  expect(e.db.prepare("SELECT COUNT(*) AS n FROM rule_state WHERE target_kind = 'ac'").get().n).toBe(0);
});
