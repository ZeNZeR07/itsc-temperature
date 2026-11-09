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
    '🔴 Gateway ออฟไลน์',
    'Gateway: ห้องแล็บ (lab)',
    'ออฟไลน์มาแล้ว 2 นาที',
    'สถานะ: เปิดอยู่',
    'เวลา: 3/11/2569 14:05',
    'ดูรายละเอียด: https://x/incidents/5',
  ]);
  expect(t).not.toMatch(/ห้อง:|ค่า:/);
  expect(formatIncidentMessage(GW_INC(), { name: 'lab', topic: 'lab' }, 'opened', OPTS)).toContain('\nGateway: lab\n'); // name = topic: shown once
});

test('recovered says how long the outage lasted; reminder counts up to now; reopened is marked', () => {
  const rec = formatIncidentMessage(GW_INC({ closed_at: OPENED + 60000 }), { name: 'lab', topic: 'lab' }, 'recovered', OPTS);
  expect(rec).toContain('🟢 กลับสู่ปกติ: Gateway ออฟไลน์');
  expect(rec).toContain('กลับมาออนไลน์หลังหลุด 3 นาที');
  const rem = formatIncidentMessage(GW_INC(), { name: 'lab', topic: 'lab' }, 'reminder', { ...OPTS, now: OPENED + 28 * 60000 });
  expect(rem).toContain('ออฟไลน์มาแล้ว 30 นาที');
  const re = formatIncidentMessage(GW_INC({ detail: { topic: 'lab', flaps: 2, offlineSince: OPENED - 130000 }, trigger_value: 130 }), { name: 'lab', topic: 'lab' }, 'reopened', OPTS);
  expect(re).toContain('🔴 Gateway ออฟไลน์');
  expect(re).toContain('สถานะ: หลุดอีกครั้ง');
});

test('sensor offline keeps the room line when known and omits it when not', () => {
  const inc = { id: 6, type: 'sensor_offline', target_kind: 'sensor', trigger_value: 200, opened_at: OPENED, closed_at: null, detail: { offlineSince: OPENED - 200000 } };
  expect(formatIncidentMessage(inc, { name: 'โต๊ะกลาง', roomName: 'ITSC' }, 'opened', OPTS)).toContain('ห้อง: ITSC\nเซนเซอร์: โต๊ะกลาง\nออฟไลน์มาแล้ว 3 นาที');
  expect(formatIncidentMessage(inc, { name: 'โต๊ะกลาง', roomName: null }, 'opened', OPTS)).not.toContain('ห้อง:');
  // any other incident without a known room also drops the line instead of printing "ห้อง: -"
  const temp = { id: 7, type: 'temp_out_of_range', target_kind: 'sensor', trigger_value: 27, opened_at: OPENED, detail: null };
  expect(formatIncidentMessage(temp, { name: 'S', roomName: null }, 'opened', OPTS)).not.toContain('ห้อง:');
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
  expect(out[0]).toContain('Gateway lab หลุด/กลับมา 6 ครั้งใน 10 นาที (ล่าสุด: ออนไลน์)');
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
  expect(held[0]).toContain('🟢 กลับสู่ปกติ');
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
  return { clock, incidents, notifier, lwt, stop: () => { incidents.stop(); rules.stop(); notifier.stop(); } };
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
  b.lwt(false);
  await b.clock.advance(3 * 60000);
  expect(b.incidents.list()).toHaveLength(1);
  expect(b.notifier.queue.pendingCount()).toBe(1);
  expect(b.notifier.queue.nextDue().text).toMatch(/ออฟไลน์มาแล้ว [23] นาที/);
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
  expect(summary[1]).toContain('Gateway lab หลุด/กลับมา 1 ครั้งใน 10 นาที (ล่าสุด: ออฟไลน์)');
  b.stop();
});

test('an incident opened before t21 (no offlineSince) still gets a sensible duration instead of 0 seconds', () => {
  const old = GW_INC({ trigger_value: 0, detail: { topic: 'lab' } });
  const t = { name: 'lab', topic: 'lab' };
  expect(formatIncidentMessage(old, t, 'reminder', { ...OPTS, now: OPENED + 600000 })).toContain('ออฟไลน์มาแล้ว 10 นาที');
  expect(formatIncidentMessage({ ...old, closed_at: OPENED + 300000 }, t, 'recovered', OPTS)).toContain('กลับมาออนไลน์หลังหลุด 5 นาที');
  expect(formatIncidentMessage(old, t, 'opened', OPTS)).toContain('ออฟไลน์มาแล้ว 0 วินาที');
});
