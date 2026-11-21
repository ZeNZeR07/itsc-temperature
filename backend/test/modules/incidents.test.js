import { test, expect } from 'vitest';
import { openDb, runMigrations } from '../../src/core/db.js';
import { createEventBus } from '../../src/core/eventBus.js';
import { createFakeClock } from '../../src/core/clock.js';
import { createDevicesRepo } from '../../src/modules/devices/repo.js';
import { createIncidentsService } from '../../src/modules/incidents/service.js';

function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const bus = createEventBus();
  const clock = createFakeClock(Date.UTC(2026, 10, 3, 3, 0, 0));
  const devices = createDevicesRepo(db, { clock });
  const s = devices.ensureSensor({ mac: 'a4c1384167e1', gatewayId: devices.touchGateway('gw').id, label: 'โต๊ะกลาง' });
  devices.updateSensor(s.id, { roomId: 1, state: 'active' });
  const notes = [];
  const changes = [];
  bus.on('incident.notify', (p) => notes.push(p));
  bus.on('incident.changed', (p) => changes.push(p));
  const mk = () => { const svc = createIncidentsService({ db, bus, clock }); svc.start(); return svc; };
  const sig = (signal, over = {}) => bus.emit('rule.signal', { ruleKey: 'temp_out_of_range', targetKind: 'sensor', targetId: s.id, signal, value: 28, detail: {}, ...over });
  const user = db.prepare("INSERT INTO users(username, display_name, password_hash, role) VALUES ('u','ช่าง','x','staff')").run().lastInsertRowid;
  return { db, bus, clock, s, notes, changes, mk, sig, user: Number(user) };
}

test('trigger opens an incident once and notifies; duplicate triggers do nothing', () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger'); e.sig('trigger'); e.sig('trigger');
  const list = svc.list();
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ state: 'open', type: 'temp_out_of_range', trigger_value: 28, notify_count: 1 });
  expect(list[0].target).toMatchObject({ name: 'โต๊ะกลาง', roomId: 1 });
  expect(e.notes).toEqual([{ incidentId: list[0].id, kind: 'opened' }]);
});

test('clear auto-resolves an open incident with a recovered notice', () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger'); e.sig('clear');
  const inc = svc.list()[0];
  expect(inc.state).toBe('auto_resolved');
  expect(inc.closed_at).not.toBeNull();
  expect(e.notes.map((n) => n.kind)).toEqual(['opened', 'recovered']);
});

test('clear does not touch technician_requested; resolve closes it', () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger');
  const id = svc.list()[0].id;
  svc.requestTechnician(id, e.user, 'โทรแล้ว');
  e.sig('clear');
  expect(svc.get(id).state).toBe('technician_requested');
  expect(e.notes.map((n) => n.kind)).toEqual(['opened', 'technician_requested']); // pressing แจ้งช่าง sends one message (with the note)
  expect(e.notes[1]).toMatchObject({ incidentId: id, kind: 'technician_requested', note: 'โทรแล้ว' });
  svc.resolve(id, e.user);
  expect(svc.get(id).state).toBe('resolved');
  expect(svc.get(id).events.map((x) => x.action)).toEqual(['opened', 'technician_requested', 'resolved']);
  expect(svc.get(id).events[1]).toMatchObject({ note: 'โทรแล้ว', actor_user_id: e.user, actor_name: 'ช่าง' });
});

test('invalid transitions throw', () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger'); e.sig('clear');
  const id = svc.list()[0].id;
  expect(() => svc.resolve(id, e.user)).toThrow('invalid_transition');
  expect(() => svc.requestTechnician(id, e.user)).toThrow('invalid_transition');
  e.sig('trigger');
  const id2 = svc.list()[0].id;
  svc.requestTechnician(id2, e.user);
  expect(() => svc.requestTechnician(id2, e.user)).toThrow('invalid_transition');
});

test('after resolve a new trigger opens a new incident with a new id', () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger');
  const first = svc.list()[0].id;
  svc.resolve(first, e.user);
  e.sig('trigger');
  const all = svc.list();
  expect(all).toHaveLength(2);
  expect(all[0].id).not.toBe(first);
  expect(all[0].state).toBe('open');
});

test('notes are validated and recorded', () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger');
  const id = svc.list()[0].id;
  expect(() => svc.addNote(id, e.user, '')).toThrow();
  expect(() => svc.addNote(id, e.user, 'x'.repeat(1001))).toThrow();
  svc.addNote(id, e.user, 'ตรวจแล้ว');
  expect(svc.get(id).events.at(-1)).toMatchObject({ action: 'note', note: 'ตรวจแล้ว' });
});

test('reminders: repeat_max=2 every 30 min gives exactly 2 reminders in 90 min', async () => {
  const e = setup();
  e.db.prepare("UPDATE alert_rules SET repeat_max = 2, repeat_interval_min = 30 WHERE rule_key = 'temp_out_of_range'").run();
  const svc = e.mk();
  e.sig('trigger');
  await e.clock.advance(90 * 60000);
  expect(e.notes.filter((n) => n.kind === 'reminder')).toHaveLength(2);
  expect(svc.list()[0].notify_count).toBe(3);
});

test('default repeat_max=0 never reminds; technician request stops reminders', async () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger');
  await e.clock.advance(120 * 60000);
  expect(e.notes.filter((n) => n.kind === 'reminder')).toHaveLength(0);

  e.db.prepare("UPDATE alert_rules SET repeat_max = 5, repeat_interval_min = 30 WHERE rule_key = 'temp_out_of_range'").run();
  await e.clock.advance(30 * 60000);
  expect(e.notes.filter((n) => n.kind === 'reminder')).toHaveLength(1);
  svc.requestTechnician(svc.list()[0].id, e.user);
  await e.clock.advance(120 * 60000);
  expect(e.notes.filter((n) => n.kind === 'reminder')).toHaveLength(1);
});

test('restart: new service on the same db does not duplicate or re-notify (Review Focus 2)', () => {
  const e = setup();
  e.mk();
  e.sig('trigger');
  expect(e.notes).toHaveLength(1);
  const e2 = e.mk(); // second service instance listening too
  e2.stop();
  // simulate restart: fresh bus, fresh service, same db
  const bus2 = createEventBus();
  const notes2 = [];
  bus2.on('incident.notify', (p) => notes2.push(p));
  const svc2 = createIncidentsService({ db: e.db, bus: bus2, clock: e.clock });
  svc2.start();
  bus2.emit('rule.signal', { ruleKey: 'temp_out_of_range', targetKind: 'sensor', targetId: e.s.id, signal: 'trigger', value: 28, detail: {} });
  expect(svc2.list()).toHaveLength(1);
  expect(notes2).toHaveLength(0);
});

test('list filters by state, type, room and paginates', () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger');
  e.sig('trigger', { ruleKey: 'low_battery' });
  expect(svc.list({ type: 'low_battery' })).toHaveLength(1);
  expect(svc.list({ state: 'resolved' })).toHaveLength(0);
  expect(svc.list({ roomId: 1 })).toHaveLength(2);
  expect(svc.list({ roomId: 999 })).toHaveLength(0);
  expect(svc.list({ limit: 1 })).toHaveLength(1);
  expect(svc.get(9999)).toBeNull();
});

test('changes emit incident.changed with id and state', () => {
  const e = setup();
  e.mk();
  e.sig('trigger');
  expect(e.changes[0]).toMatchObject({ state: 'open' });
});

// ---- t21-flap-protection: re-open instead of a new incident ----
function setupGw() {
  const e = setup();
  const gw = e.db.prepare("SELECT id FROM gateways WHERE topic = 'gw'").get();
  const gsig = (signal, over = {}) => e.bus.emit('rule.signal', {
    ruleKey: 'gateway_offline', targetKind: 'gateway', targetId: gw.id, signal, value: 120, detail: { topic: 'gw', offlineSince: e.clock.now() - 120000 }, ...over,
  });
  return { ...e, gw, gsig };
}

test('t21 a gateway that drops again within 10 min re-opens the same incident (flap counter, timeline, notify)', async () => {
  const e = setupGw();
  const svc = e.mk();
  e.gsig('trigger');
  const id = svc.list()[0].id;
  await e.clock.advance(3 * 60000);
  e.gsig('clear');
  expect(svc.get(id).state).toBe('auto_resolved');
  await e.clock.advance(4 * 60000);
  e.gsig('trigger', { value: 130 });
  expect(svc.list()).toHaveLength(1);
  const inc = svc.get(id);
  expect(inc).toMatchObject({ state: 'open', closed_at: null, trigger_value: 130, notify_count: 1 });
  expect(inc.detail.flaps).toBe(1);
  expect(inc.detail.lastReopenedAt).toBe(e.clock.now()); // the incident page shows when the outage now counted began
  expect(inc.events.map((x) => x.action)).toEqual(['opened', 'auto_resolved', 'reopened']);
  expect(e.notes.map((n) => n.kind)).toEqual(['opened', 'recovered', 'reopened']);
  // and again
  e.gsig('clear'); e.gsig('trigger');
  expect(svc.get(id).detail.flaps).toBe(2);
  expect(svc.list()).toHaveLength(1);
});

test('t21 after reopen_within_min a drop opens a NEW incident; a human-resolved incident is never re-opened', async () => {
  const e = setupGw();
  const svc = e.mk();
  e.gsig('trigger'); e.gsig('clear');
  await e.clock.advance(11 * 60000);
  e.gsig('trigger');
  expect(svc.list()).toHaveLength(2);
  const newest = svc.list()[0];
  expect(newest.detail.flaps ?? 0).toBe(0);
  svc.resolve(newest.id, e.user);
  e.gsig('trigger');
  expect(svc.list()).toHaveLength(3);
});

test('t21 reopen_within_min = 0 switches re-opening off; sensors use the same logic', () => {
  const e = setupGw();
  const svc = e.mk();
  e.db.prepare("UPDATE alert_rules SET params = json_set(params, '$.reopen_within_min', 0) WHERE rule_key = 'gateway_offline'").run();
  e.gsig('trigger'); e.gsig('clear'); e.gsig('trigger');
  expect(svc.list()).toHaveLength(2);

  const ssig = (signal) => e.sig(signal, { ruleKey: 'sensor_offline', value: 200, detail: { roomId: 1, offlineSince: e.clock.now() - 200000 } });
  ssig('trigger'); ssig('clear'); ssig('trigger');
  const sensorIncs = svc.list({ type: 'sensor_offline' });
  expect(sensorIncs).toHaveLength(1);
  expect(sensorIncs[0].detail.flaps).toBe(1);
  expect(e.notes.filter((n) => n.incidentId === sensorIncs[0].id).map((n) => n.kind)).toEqual(['opened', 'recovered', 'reopened']);
});

test('t21 other rules never re-open (temperature flaps keep making new incidents)', () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger'); e.sig('clear'); e.sig('trigger');
  expect(svc.list()).toHaveLength(2);
});

test('t21 gateway target info carries the topic', () => {
  const e = setupGw();
  const svc = e.mk();
  e.gsig('trigger');
  expect(svc.list()[0].target).toMatchObject({ name: 'gw', topic: 'gw' });
});

test('t21 a technician_requested offline incident records when the device came back (detail.onlineAt) but stays open', async () => {
  const e = setupGw();
  const svc = e.mk();
  e.gsig('trigger');
  const id = svc.list()[0].id;
  svc.requestTechnician(id, e.user);
  await e.clock.advance(5 * 60000);
  e.gsig('clear');
  const back = svc.get(id);
  expect(back.state).toBe('technician_requested'); // only a human closes it
  expect(back.detail.onlineAt).toBe(e.clock.now());
  expect(e.notes.map((n) => n.kind)).toEqual(['opened', 'technician_requested']); // no "recovered" message for a human-owned incident
  // it drops again: the stale onlineAt is removed and the new outage start is recorded
  await e.clock.advance(60000);
  const again = e.clock.now() - 1000;
  e.gsig('trigger', { detail: { topic: 'gw', offlineSince: again } });
  const d = svc.get(id).detail;
  expect(d.onlineAt).toBeUndefined();
  expect(d.offlineSince).toBe(again);
});

test('g2 P9: get() says whether the target is STILL abnormal (the rule engine state), so the page can ask before "ซ่อมแล้ว"', () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger');
  const id = svc.list()[0].id;
  const putState = (state) => e.db.prepare("INSERT INTO rule_state(rule_key, target_kind, target_id, state) VALUES ('temp_out_of_range','sensor',?,?) ON CONFLICT(rule_key, target_kind, target_id) DO UPDATE SET state = excluded.state").run(e.s.id, JSON.stringify(state));
  expect(svc.get(id).stillAbnormal).toBe(false); // no engine state yet
  putState({ active: true, out: 5, in: 0 });
  expect(svc.get(id).stillAbnormal).toBe(true);
  putState({ active: false, out: 0, in: 5 });
  expect(svc.get(id).stillAbnormal).toBe(false);
  // a closed incident is never "still abnormal"
  putState({ active: true });
  svc.resolve(id, e.user);
  expect(svc.get(id).stillAbnormal).toBe(false);
  expect(svc.list()[0].stillAbnormal).toBeUndefined(); // only the detail (one query per incident would slow the list)
});

test('g2 P10: state=closed lists auto_resolved + resolved only; state=active the rest', () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger');
  e.sig('trigger', { ruleKey: 'low_battery' });
  e.sig('trigger', { ruleKey: 'low_battery', targetId: e.s.id, signal: 'clear', value: 90 });
  const [a, b] = svc.list();
  svc.resolve(svc.list({ type: 'temp_out_of_range' })[0].id, e.user);
  expect(svc.list({ state: 'closed' }).map((i) => i.state).sort()).toEqual(['auto_resolved', 'resolved']);
  expect(svc.list({ state: 'active' })).toHaveLength(0);
  expect(a.id).not.toBe(b.id);
});

test('g2 fix: an ac_zone incident is still abnormal while ANY of its AC units is active in the engine (rule_state is per ac)', () => {
  const e = setup();
  const devices = createDevicesRepo(e.db, { clock: e.clock });
  const a1 = devices.createAcUnit({ roomId: 1, code: 'AC-1', name: 'แอร์ 1', x_m: 1, y_m: 1 });
  const a2 = devices.createAcUnit({ roomId: 1, code: 'AC-2', name: 'แอร์ 2', x_m: 2, y_m: 1 });
  const svc = e.mk();
  e.sig('trigger', { ruleKey: 'ac_zone_hotter', targetKind: 'ac_zone', targetId: a1.id, detail: { acIds: [a1.id, a2.id], codes: 'AC-1, AC-2' } });
  const id = svc.list()[0].id;
  const putState = (acId, active) => e.db.prepare("INSERT INTO rule_state(rule_key, target_kind, target_id, state) VALUES ('ac_zone_hotter','ac',?,?) ON CONFLICT(rule_key, target_kind, target_id) DO UPDATE SET state = excluded.state").run(acId, JSON.stringify({ active }));
  expect(svc.get(id).stillAbnormal).toBe(false); // engine state not there yet
  putState(a1.id, false);
  putState(a2.id, true); // only the second unit of the zone is still hot
  expect(svc.get(id).stillAbnormal).toBe(true);
  putState(a2.id, false);
  expect(svc.get(id).stillAbnormal).toBe(false);
});

test('g2 fix: แจ้งช่าง without Telegram records channel "none" on the event and queues NO message; with Telegram it records "telegram"', () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger');
  const id = svc.list()[0].id;
  svc.requestTechnician(id, e.user, 'โทรแล้ว', { telegram: false });
  expect(e.notes.map((n) => n.kind)).toEqual(['opened']); // no stale "🛠 แจ้งช่าง" message waiting for a later Telegram setup
  const ev = svc.get(id).events.find((x) => x.action === 'technician_requested');
  expect(ev).toMatchObject({ note: 'โทรแล้ว', channel: 'none' });

  e.sig('trigger', { ruleKey: 'low_battery' });
  const id2 = svc.list({ type: 'low_battery' })[0].id;
  svc.requestTechnician(id2, e.user, undefined, { telegram: true });
  expect(e.notes.at(-1)).toMatchObject({ incidentId: id2, kind: 'technician_requested' });
  expect(svc.get(id2).events.find((x) => x.action === 'technician_requested').channel).toBe('telegram');
  expect(svc.get(id2).events[0].channel).toBeNull(); // other events carry no channel
});

test('g1 part 4: the clear signal stores the value the target came back with (detail.clearValue); trigger_value stays the opening value', () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger', { value: 26.1, detail: { roomId: 1 } });
  e.sig('clear', { value: 25.8 });
  const inc = svc.list()[0];
  expect(inc).toMatchObject({ state: 'auto_resolved', trigger_value: 26.1 });
  expect(inc.detail).toMatchObject({ roomId: 1, clearValue: 25.8 });
  expect(svc.get(inc.id).detail.clearValue).toBe(25.8);
});

test('g1 part 4: low_battery stores its clear value too; an offline clear (value = seconds) does not', () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger', { ruleKey: 'low_battery', value: 15 });
  e.sig('clear', { ruleKey: 'low_battery', value: 90 });
  expect(svc.list({ type: 'low_battery' })[0].detail.clearValue).toBe(90);
  e.sig('trigger', { ruleKey: 'sensor_offline', value: 240, detail: { offlineSince: 1 } });
  e.sig('clear', { ruleKey: 'sensor_offline', value: 300, detail: { offlineSince: 1 } });
  expect(svc.list({ type: 'sensor_offline' })[0].detail.clearValue).toBeUndefined();
});

// ---- g7-telegram-wording part 1: what the messages / the page need from the incidents service ----
test('g7: the technician notice names who pressed the button', () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger');
  const [inc] = svc.list();
  svc.requestTechnician(inc.id, e.user, 'โทรแล้ว', { telegram: true });
  expect(e.notes.at(-1)).toEqual({ incidentId: inc.id, kind: 'technician_requested', note: 'โทรแล้ว', by: 'ช่าง' });
});

test('g7: get() gives the highest minute average while a temperature incident lasted; direction of old incidents comes from the limits', async () => {
  const e = setup();
  const svc = e.mk();
  e.db.prepare("UPDATE settings SET value = '18' WHERE key = 'temp_min'").run();
  e.db.prepare("UPDATE settings SET value = '26' WHERE key = 'temp_max'").run();
  e.sig('trigger', { value: 26.1 }); // no detail.direction stored (an incident from before this change)
  const [inc] = svc.list();
  expect(inc.detail.direction).toBe('high');
  const t0 = Math.floor(e.clock.now() / 60000) * 60000;
  const ins = e.db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, samples) VALUES (?, ?, ?, ?, ?, 6)');
  for (const [i, v] of [26.1, 26.4, 25.9, 26.2].entries()) ins.run(t0 + i * 60000, e.s.id, v, v - 0.1, v + 0.1);
  await e.clock.advance(5 * 60000);
  expect(svc.get(inc.id).peak).toEqual({ max: 26.4, min: 25.9 });
  e.sig('clear', { value: 25.9 });
  expect(svc.get(inc.id).peak.max).toBe(26.4);
});

test('g7: a low temperature reads "low"; an AC or offline incident has no peak', () => {
  const e = setup();
  const svc = e.mk();
  e.sig('trigger', { value: 17.2 });
  expect(svc.list()[0].detail.direction).toBe('low');
  e.sig('trigger', { ruleKey: 'sensor_offline', value: 300, detail: { offlineSince: 1 } });
  const off = svc.list({ type: 'sensor_offline' })[0];
  expect(svc.get(off.id).peak).toBeUndefined();
});

test('g7: a gateway incident knows how many sensors go dark with it and in which centres', () => {
  const e = setup();
  const svc = e.mk();
  const gw = e.db.prepare('SELECT id FROM gateways LIMIT 1').get();
  e.db.prepare('UPDATE sensors SET gateway_id = ? WHERE id = ?').run(gw.id, e.s.id);
  e.bus.emit('rule.signal', { ruleKey: 'gateway_offline', targetKind: 'gateway', targetId: gw.id, signal: 'trigger', value: 120, detail: { offlineSince: 1 } });
  const [inc] = svc.list({ type: 'gateway_offline' });
  expect(inc.target.impact).toEqual({ sensors: 1, rooms: ['ITSC Corner Co-Working'] });
});
