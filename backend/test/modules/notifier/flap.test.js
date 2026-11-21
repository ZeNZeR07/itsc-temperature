import { test, expect } from 'vitest';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { createEventBus } from '../../../src/core/eventBus.js';
import { createFakeClock } from '../../../src/core/clock.js';
import { createSettingsRepo } from '../../../src/modules/settings/repo.js';
import { createDevicesRepo } from '../../../src/modules/devices/repo.js';
import { createRulesEngine } from '../../../src/modules/rules/engine.js';
import { createIncidentsService } from '../../../src/modules/incidents/service.js';
import { createNotificationQueue } from '../../../src/modules/notifier/queue.js';
import { createNotifier } from '../../../src/modules/notifier/index.js';
import { formatIncidentMessage } from '../../../src/modules/notifier/format.js';

// t21-flap-protection: message text, Telegram rate limit / merge, queue cap, and the whole chain with a fake clock.
const silent = { info() {}, warn() {}, error() {}, debug() {} };
const OPENED = Date.UTC(2026, 10, 3, 7, 5, 0); // 14:05 Bangkok
const OPTS = { baseUrl: 'https://x', timezone: 'Asia/Bangkok' };
const CONFIG = { telegramBotToken: 'T', publicBaseUrl: 'https://x', timezone: 'Asia/Bangkok' };
const GW_INC = (over = {}) => ({
  id: 5, type: 'gateway_offline', target_kind: 'gateway', target_id: 2, trigger_value: 120, opened_at: OPENED, closed_at: null,
  detail: { topic: 'lab', offlineSince: OPENED - 120000 }, ...over,
});

test('gateway offline message: how long, "Gateway: name (topic)", no room line, no "ค่า: 0 วินาที"', () => {
  const t = formatIncidentMessage(GW_INC(), { name: 'ห้องแล็บ', topic: 'lab', roomName: null }, 'opened', OPTS);
  expect(t.split('\n')).toEqual([
    '🔴 Gateway ขาดการเชื่อมต่อ',
    'Gateway: ห้องแล็บ (lab)',
    'ไม่ได้รับสัญญาณมา: 2 นาที (ล่าสุด 14:03 น.)',
    'ควรตรวจ: ปลั๊กไฟของ gateway และ Wi-Fi/hotspot ของเครื่อง server',
    'ดูรายละเอียด: https://x/incidents/5',
  ]);
  expect(t).not.toMatch(/ห้อง:|ค่า:/);
  expect(formatIncidentMessage(GW_INC(), { name: 'lab', topic: 'lab' }, 'opened', OPTS)).toContain('\nGateway: lab\n'); // name = topic: shown once
});

test('recovered says how long the outage lasted; reminder counts up to now; reopened is marked', () => {
  const rec = formatIncidentMessage(GW_INC({ closed_at: OPENED + 60000 }), { name: 'lab', topic: 'lab' }, 'recovered', OPTS);
  expect(rec).toContain('🟢 Gateway กลับมาเชื่อมต่อแล้ว');
  expect(rec).toContain('ขาดไป: 3 นาที (14:03–14:06 น.)');
  expect(rec).not.toContain('ไม่ได้รับสัญญาณมา');
  const rem = formatIncidentMessage(GW_INC(), { name: 'lab', topic: 'lab' }, 'reminder', { ...OPTS, now: OPENED + 28 * 60000 });
  expect(rem).toContain('ไม่ได้รับสัญญาณมา: 30 นาที (ล่าสุด 14:03 น.)');
  const re = formatIncidentMessage(GW_INC({ detail: { topic: 'lab', flaps: 2, offlineSince: OPENED - 130000 }, trigger_value: 130 }), { name: 'lab', topic: 'lab' }, 'reopened', OPTS);
  expect(re).toContain('🔴 Gateway ขาดการเชื่อมต่อ (หลุดอีกครั้ง)');
  expect(re).not.toContain('สถานะ:');
});

test('sensor offline keeps the room line when known and omits it when not', () => {
  const inc = { id: 6, type: 'sensor_offline', target_kind: 'sensor', trigger_value: 200, opened_at: OPENED, closed_at: null, detail: { offlineSince: OPENED - 200000 } };
  expect(formatIncidentMessage(inc, { name: 'โต๊ะกลาง', roomName: 'ITSC' }, 'opened', OPTS)).toContain('ศูนย์: ITSC\nเซนเซอร์: โต๊ะกลาง\nไม่ได้รับข้อมูลมา: 3 นาที (ค่าล่าสุด 14:01 น.)');
  expect(formatIncidentMessage(inc, { name: 'โต๊ะกลาง', roomName: null }, 'opened', OPTS)).not.toContain('ศูนย์:');
  // any other incident without a known room also drops the line instead of printing "ห้อง: -"
  const temp = { id: 7, type: 'temp_out_of_range', target_kind: 'sensor', trigger_value: 27, opened_at: OPENED, detail: null };
  expect(formatIncidentMessage(temp, { name: 'S', roomName: null }, 'opened', OPTS)).not.toContain('ศูนย์:');
});

function notifierSetup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const bus = createEventBus();
  const clock = createFakeClock(1_000_000);
  const settings = createSettingsRepo(db);
  const incs = new Map();
  const notifier = createNotifier({ db, bus, clock, settings, config: CONFIG, logger: silent, incidents: { get: (id) => incs.get(id) ?? null }, fetch: async () => ({}) });
  notifier.start();
  const add = (inc) => incs.set(inc.id, { target: { name: 'lab', topic: 'lab', roomName: null }, ...inc });
  const texts = () => {
    const out = [];
    for (let r = notifier.queue.nextDue(); r; r = notifier.queue.nextDue()) { out.push(r.text); notifier.queue.markSent(r.id); }
    return out;
  };
  return { db, bus, clock, notifier, add, texts, emit: (id, kind) => bus.emit('incident.notify', { incidentId: id, kind }) };
}

test('Telegram: at most one message per target per window; the rest is merged into one summary when the window ends', async () => {
  const e = notifierSetup();
  e.add(GW_INC());
  e.emit(5, 'opened'); // the first message goes out at once
  expect(e.texts()).toHaveLength(1);
  for (let i = 0; i < 6; i++) { await e.clock.advance(30000); e.emit(5, 'recovered'); await e.clock.advance(1000); e.emit(5, 'reopened'); }
  e.emit(5, 'recovered');
  expect(e.texts()).toHaveLength(0); // everything inside the window is held back
  await e.clock.advance(10 * 60000); // the window ends
  const out = e.texts();
  expect(out).toHaveLength(1);
  expect(out[0]).toContain('สัญญาณไม่นิ่ง\nGateway: lab\nหลุดแล้วกลับมา: 7 ครั้งใน 10 นาที\nตอนนี้: เชื่อมต่อได้แล้ว');
  expect(out[0]).toContain('https://x/incidents/5');
  e.emit(5, 'reopened'); // a new window began when the summary went out
  expect(e.texts()).toHaveLength(0);
  await e.clock.advance(10 * 60000);
  expect(e.texts()).toHaveLength(1);
  e.notifier.stop();
});

test('Telegram: a single held message is sent as itself; after a quiet window the next one goes out at once', async () => {
  const e = notifierSetup();
  e.add(GW_INC());
  e.emit(5, 'opened');
  await e.clock.advance(60000);
  e.emit(5, 'recovered');
  expect(e.texts()).toHaveLength(1);
  await e.clock.advance(9 * 60000);
  const held = e.texts();
  expect(held).toHaveLength(1);
  expect(held[0]).toContain('🟢 Gateway กลับมาเชื่อมต่อแล้ว');
  await e.clock.advance(30 * 60000);
  e.emit(5, 'reopened');
  expect(e.texts()).toHaveLength(1);
  e.notifier.stop();
});

test('Telegram: reminders are not rate limited; targets and other rules are independent; window 0 switches it off', () => {
  const e = notifierSetup();
  e.add(GW_INC());
  e.add(GW_INC({ id: 8, target_id: 3 }));
  e.add({ id: 9, type: 'temp_out_of_range', target_kind: 'sensor', target_id: 1, trigger_value: 28, opened_at: OPENED, detail: {}, target: { name: 'S', roomName: 'R' } });
  e.emit(5, 'opened'); e.emit(5, 'reminder'); e.emit(5, 'reminder');
  e.emit(8, 'opened');
  e.emit(9, 'opened'); e.emit(9, 'recovered'); e.emit(9, 'opened');
  expect(e.texts()).toHaveLength(7);
  e.db.prepare("UPDATE alert_rules SET params = json_set(params, '$.notify_window_min', 0) WHERE rule_key = 'gateway_offline'").run();
  e.emit(5, 'recovered'); e.emit(5, 'reopened');
  expect(e.texts()).toHaveLength(2);
  e.notifier.stop();
});

test('queue: never more than 20 unsent messages per incident — the oldest are dropped', () => {
  const db = openDb(':memory:');
  runMigrations(db);
  const queue = createNotificationQueue({ db, clock: createFakeClock(1000) });
  for (let i = 1; i <= 25; i++) queue.enqueue(5, `m${i}`);
  queue.enqueue(6, 'other');
  expect(queue.pendingCount()).toBe(21);
  expect(queue.nextDue().text).toBe('m6');
});

// The whole chain (LWT -> rules engine -> incidents -> notifier) on one bus with a fake clock.
function chain() {
  const db = openDb(':memory:');
  runMigrations(db);
  const bus = createEventBus();
  const clock = createFakeClock(Date.UTC(2026, 10, 3, 7, 0, 0));
  const settings = createSettingsRepo(db);
  const devices = createDevicesRepo(db, { clock });
  const gw = devices.touchGateway('lab');
  const incidents = createIncidentsService({ db, bus, clock });
  const rules = createRulesEngine({ db, bus, clock, settings, devices });
  const notifier = createNotifier({ db, bus, clock, settings, config: CONFIG, logger: silent, incidents, fetch: async () => ({}) });
  incidents.start(); rules.start(); notifier.start();
  clock.setInterval(() => bus.emit('minute.closed', { tsMin: clock.now() }), 60000);
  const lwt = (online) => { devices.touchGateway('lab'); devices.setGatewayOnline('lab', online); bus.emit('gateway.status', { gatewayId: gw.id, topic: 'lab', online }); };
  // the rules engine opens nothing in its first after_s (3 min); the gateway keeps talking meanwhile
  const warm = async () => { for (let i = 0; i < 4; i++) { devices.touchGateway('lab'); await clock.advance(60000); } };
  return { clock, incidents, notifier, lwt, warm, stop: () => { incidents.stop(); rules.stop(); notifier.stop(); } };
}

test('1-second flap loop for 10 minutes -> 0 incidents and 0 Telegram messages', async () => {
  const a = chain();
  for (let i = 0; i < 600; i++) { a.lwt(i % 2 === 1); await a.clock.advance(1000); }
  a.lwt(true);
  await a.clock.advance(60000);
  expect(a.incidents.list()).toHaveLength(0);
  expect(a.notifier.queue.pendingCount()).toBe(0);
  a.stop();
});

test('offline 3 minutes -> 1 incident, 1 message; flap after the resolve within 10 min -> the same incident, re-opened with a counter', async () => {
  const b = chain();
  await b.warm();
  b.lwt(false);
  await b.clock.advance(3 * 60000);
  expect(b.incidents.list()).toHaveLength(1);
  expect(b.notifier.queue.pendingCount()).toBe(1);
  expect(b.notifier.queue.nextDue().text).toMatch(/ไม่ได้รับสัญญาณมา: [23] นาที/);
  b.lwt(true); // the recovery is inside the 10-minute window: held back
  expect(b.notifier.queue.pendingCount()).toBe(1);
  await b.clock.advance(60000);
  b.lwt(false);
  await b.clock.advance(3 * 60000);
  const incs = b.incidents.list();
  expect(incs).toHaveLength(1);
  expect(incs[0].state).toBe('open');
  expect(incs[0].detail.flaps).toBe(1);
  expect(b.incidents.get(incs[0].id).events.map((x) => x.action)).toEqual(['opened', 'auto_resolved', 'reopened']);
  await b.clock.advance(10 * 60000);
  const summary = [];
  for (let r = b.notifier.queue.nextDue(); r; r = b.notifier.queue.nextDue()) { summary.push(r.text); b.notifier.queue.markSent(r.id); }
  expect(summary).toHaveLength(2); // the 1st message + one summary of the recovery and the 2nd drop
  expect(summary[1]).toContain('สัญญาณไม่นิ่ง\nGateway: lab\nหลุดแล้วกลับมา: 2 ครั้งใน 10 นาที\nตอนนี้: ยังหลุดอยู่');
  b.stop();
});

test('an incident opened before t21 (no offlineSince) still gets a sensible duration instead of 0 seconds', () => {
  const old = GW_INC({ trigger_value: 0, detail: { topic: 'lab' } });
  const t = { name: 'lab', topic: 'lab' };
  expect(formatIncidentMessage(old, t, 'reminder', { ...OPTS, now: OPENED + 600000 })).toContain('ไม่ได้รับสัญญาณมา: 10 นาที');
  expect(formatIncidentMessage({ ...old, closed_at: OPENED + 300000 }, t, 'recovered', OPTS)).toContain('ขาดไป: 5 นาที');
  // nothing measurable (grace 0 / pre-t21): the line is left out instead of "0 วินาที"
  expect(formatIncidentMessage(old, t, 'opened', OPTS)).not.toMatch(/ไม่ได้รับสัญญาณมา|0 วินาที|ค่า:/);
});

test('the Telegram line says "ศูนย์:" like the web, never "ห้อง:"', () => {
  const inc = { id: 6, type: 'sensor_offline', target_kind: 'sensor', trigger_value: 200, opened_at: OPENED, closed_at: null, detail: { offlineSince: OPENED - 200000 } };
  const t = formatIncidentMessage(inc, { name: 'โต๊ะกลาง', roomName: 'ITSC' }, 'opened', OPTS);
  expect(t).toContain('ศูนย์: ITSC\nเซนเซอร์: โต๊ะกลาง');
  expect(t).not.toContain('ห้อง:');
});

test('a re-opened message shows the time of the new drop, not the original opened_at', () => {
  const inc = GW_INC({ detail: { topic: 'lab', flaps: 1, offlineSince: OPENED + 3000000 }, trigger_value: 120 });
  const at = OPENED + 3600000; // 15:05 Bangkok
  const t = formatIncidentMessage(inc, { name: 'lab', topic: 'lab' }, 'reopened', { ...OPTS, now: at });
  // the line says when the signal was last heard (the new drop began at 15:00), not the original opening
  expect(t).toContain('ไม่ได้รับสัญญาณมา: 2 นาที (ล่าสุด 14:55 น.)');
  expect(t).not.toContain('14:05');
});

// Same chain for a SENSOR (readings -> minute.closed -> engine -> incidents -> notifier).
function sensorChain() {
  const db = openDb(':memory:');
  runMigrations(db);
  const bus = createEventBus();
  const clock = createFakeClock(Date.UTC(2026, 10, 3, 7, 0, 0));
  const settings = createSettingsRepo(db);
  const devices = createDevicesRepo(db, { clock });
  const gw = devices.touchGateway('gw1');
  db.prepare("UPDATE alert_rules SET enabled = 0 WHERE rule_key = 'gateway_offline'").run(); // this chain is about the sensor only
  const s = devices.ensureSensor({ mac: 'a4c1384167e1', gatewayId: gw.id, label: 'โต๊ะกลาง' });
  devices.updateSensor(s.id, { roomId: 1, state: 'active' });
  const incidents = createIncidentsService({ db, bus, clock });
  const rules = createRulesEngine({ db, bus, clock, settings, devices });
  const notifier = createNotifier({ db, bus, clock, settings, config: CONFIG, logger: silent, incidents, fetch: async () => ({}) });
  incidents.start(); rules.start(); notifier.start();
  clock.setInterval(() => bus.emit('minute.closed', { tsMin: clock.now() }), 60000);
  const reading = () => db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp, battery) VALUES (?,?,?,?,?)').run(clock.now(), s.id, 24, 24, 80);
  const drain = () => { const out = []; for (let r = notifier.queue.nextDue(); r; r = notifier.queue.nextDue()) { out.push(r.text); notifier.queue.markSent(r.id); } return out; };
  return { clock, incidents, notifier, reading, drain, stop: () => { incidents.stop(); rules.stop(); notifier.stop(); } };
}

test('sensor chain: silent 4 min -> 1 incident + 1 message; back and silent again within 10 min -> same incident re-opened, one summary', async () => {
  const c = sensorChain();
  c.reading();
  await c.clock.advance(5 * 60000); // silent for 240 s at the 4th tick (after_s 180)
  expect(c.incidents.list({ type: 'sensor_offline' })).toHaveLength(1);
  const first = c.drain();
  expect(first).toHaveLength(1);
  expect(first[0]).toMatch(/ไม่ได้รับข้อมูลมา: [34] นาที/);
  c.reading(); // it talks again
  await c.clock.advance(60000);
  expect(c.incidents.list({ type: 'sensor_offline' })[0].state).toBe('auto_resolved');
  expect(c.drain()).toHaveLength(0); // the recovery is inside the window: held
  await c.clock.advance(5 * 60000); // silent again
  const incs = c.incidents.list({ type: 'sensor_offline' });
  expect(incs).toHaveLength(1);
  expect(incs[0].state).toBe('open');
  expect(incs[0].detail.flaps).toBe(1);
  expect(c.incidents.get(incs[0].id).events.map((x) => x.action)).toEqual(['opened', 'auto_resolved', 'reopened']);
  expect(c.drain()).toHaveLength(0);
  await c.clock.advance(10 * 60000);
  const out = c.drain();
  expect(out).toHaveLength(1);
  expect(out[0]).toContain('สัญญาณไม่นิ่ง');
  expect(out[0]).toContain('เซนเซอร์: โต๊ะกลาง\nหลุดแล้วกลับมา: 2 ครั้งใน 10 นาที\nตอนนี้: ยังหลุดอยู่');
  c.stop();
});

test('sensor chain: a sensor that keeps reporting every 30 s never opens an incident', async () => {
  const c = sensorChain();
  for (let i = 0; i < 40; i++) { c.reading(); await c.clock.advance(30000); }
  expect(c.incidents.list({ type: 'sensor_offline' })).toHaveLength(0);
  expect(c.notifier.queue.pendingCount()).toBe(0);
  c.stop();
});

test('long outages read "6 วัน 8 ชม." in Telegram messages (same wording as the web UI)', () => {
  const sec = (152 * 60 + 42) * 60;
  const inc = { id: 9, type: 'sensor_offline', target_kind: 'sensor', target_id: 1, trigger_value: sec, opened_at: OPENED, detail: {} };
  expect(formatIncidentMessage(inc, { name: 'โต๊ะกลาง', roomName: 'ITSC' }, 'opened', OPTS)).toContain('ไม่ได้รับข้อมูลมา: 6 วัน 8 ชม.');
});

test('g4 sensor chain: a sensor added but not heard yet opens nothing for 60 min; then one "never reported" incident + one message; it reports -> closes', async () => {
  const c = sensorChain();
  await c.clock.advance(50 * 60000); // installing: way past after_s (180 s) but inside the grace
  expect(c.incidents.list({ type: 'sensor_offline' })).toHaveLength(0);
  expect(c.notifier.queue.pendingCount()).toBe(0);
  await c.clock.advance(15 * 60000); // 65 min after added_at
  const incs = c.incidents.list({ type: 'sensor_offline' });
  expect(incs).toHaveLength(1);
  expect(incs[0].detail.neverReported).toBe(true);
  const out = c.drain();
  expect(out).toHaveLength(1);
  expect(out[0]).toMatch(/ยังไม่เคยส่งข้อมูลมา: (1 ชม\.|[56]\d นาที)/);
  expect(out[0]).not.toContain('ไม่ได้รับข้อมูลมา');
  c.reading();
  await c.clock.advance(60000);
  expect(c.incidents.list({ type: 'sensor_offline' })[0].state).toBe('auto_resolved');
  c.stop();
});

test('g4 sensor chain: the first reading inside the grace means no incident at all', async () => {
  const c = sensorChain();
  await c.clock.advance(20 * 60000);
  c.reading();
  for (let i = 0; i < 80; i++) { await c.clock.advance(30000); c.reading(); }
  expect(c.incidents.list({ type: 'sensor_offline' })).toHaveLength(0);
  c.stop();
});

test('g4 sensor chain: a never-reported incident that closes on the first reading and drops again (t21 reopen) reads "ออฟไลน์", not "ยังไม่เคยส่งข้อมูล"', async () => {
  const c = sensorChain();
  await c.clock.advance(65 * 60000); // past the 60-min grace: never-reported incident
  expect(c.incidents.list({ type: 'sensor_offline' })[0].detail.neverReported).toBe(true);
  c.drain();
  c.reading(); // finally reports -> auto_resolved
  await c.clock.advance(60000);
  expect(c.incidents.list({ type: 'sensor_offline' })[0].state).toBe('auto_resolved');
  await c.clock.advance(5 * 60000); // silent again past after_s, inside reopen_within_min -> the same incident re-opens
  const [inc] = c.incidents.list({ type: 'sensor_offline' });
  expect(inc.state).toBe('open');
  expect(inc.detail.flaps).toBe(1);
  expect(inc.detail.neverReported).not.toBe(true);
  const text = formatIncidentMessage(inc, { name: 'โต๊ะกลาง', roomName: 'ITSC' }, 'reopened', { ...OPTS, now: c.clock.now() });
  expect(text).not.toContain('ยังไม่เคยส่งข้อมูล');
  c.stop();
});

test('g4 sensor chain: technician requested on a never-reported incident; it reports then drops again -> no longer "never reported"', async () => {
  const c = sensorChain();
  await c.clock.advance(65 * 60000);
  const [inc] = c.incidents.list({ type: 'sensor_offline' });
  c.incidents.requestTechnician(inc.id, null, null, { telegram: false });
  c.reading();
  await c.clock.advance(60000);
  await c.clock.advance(5 * 60000);
  const [again] = c.incidents.list({ type: 'sensor_offline' });
  expect(again.id).toBe(inc.id);
  expect(again.detail.neverReported).not.toBe(true);
  c.stop();
});
