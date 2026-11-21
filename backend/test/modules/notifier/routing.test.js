import { test, expect, vi } from 'vitest';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { createEventBus } from '../../../src/core/eventBus.js';
import { createFakeClock } from '../../../src/core/clock.js';
import { createSettingsRepo } from '../../../src/modules/settings/repo.js';
import { createNotificationQueue } from '../../../src/modules/notifier/queue.js';
import { createTelegramSender } from '../../../src/modules/notifier/telegram.js';
import { createNotifier } from '../../../src/modules/notifier/index.js';
import { notifyToOf, defaultNotifyTo, destinationsFor, chatFor, canSend, chatsOf } from '../../../src/modules/notifier/routing.js';

// g7-telegram-wording part 2: two Telegram groups, a destination per rule.
const silent = { info() {}, warn() {}, error() {}, debug() {} };
const OPENED = Date.UTC(2026, 10, 3, 7, 5, 0);

test('defaults when a rule has no choice: temperature + AC -> main, gateway / sensor offline / battery -> admin', () => {
  for (const k of ['temp_out_of_range', 'ac_zone_hotter', 'ac_baseline_dev', 'ac_slow_cooldown']) expect(defaultNotifyTo(k)).toBe('main');
  for (const k of ['gateway_offline', 'sensor_offline', 'low_battery']) expect(defaultNotifyTo(k)).toBe('admin');
  expect(notifyToOf({}, 'gateway_offline')).toBe('admin');
  expect(notifyToOf({ notify_to: 'both' }, 'gateway_offline')).toBe('both');
  expect(notifyToOf({ notify_to: 'nonsense' }, 'temp_out_of_range')).toBe('main'); // never trust a stored value blindly
  expect(notifyToOf(undefined, 'temp_out_of_range')).toBe('main');
});

test('destinations: admin falls back to the main group while the admin group is not set (never lost)', () => {
  const both = { main: '-1', admin: '-2' };
  const noAdmin = { main: '-1', admin: null };
  expect(destinationsFor('main', both)).toEqual(['main']);
  expect(destinationsFor('admin', both)).toEqual(['admin']);
  expect(destinationsFor('both', both)).toEqual(['main', 'admin']);
  expect(destinationsFor('none', both)).toEqual([]);
  expect(destinationsFor('admin', noAdmin)).toEqual(['main']);
  expect(destinationsFor('both', noAdmin)).toEqual(['main']); // one message, not two copies in the same group
  expect(chatFor('admin', both)).toBe('-2');
  expect(chatFor('admin', noAdmin)).toBe('-1');
  expect(chatFor('main', both)).toBe('-1');
});

test('canSend needs the bot token and a chat the choice resolves to', () => {
  expect(canSend('main', { main: '-1', admin: null }, 'T')).toBe(true);
  expect(canSend('admin', { main: '-1', admin: null }, 'T')).toBe(true); // falls back
  expect(canSend('admin', { main: null, admin: '-2' }, 'T')).toBe(true);
  expect(canSend('main', { main: null, admin: '-2' }, 'T')).toBe(false); // a main-only rule needs the main group
  expect(canSend('none', { main: '-1', admin: '-2' }, 'T')).toBe(false);
  expect(canSend('main', { main: '-1', admin: '-2' }, undefined)).toBe(false);
});

function setup({ main = '-100', admin = '-200', token = 'T0KEN' } = {}) {
  const db = openDb(':memory:');
  runMigrations(db);
  const clock = createFakeClock(1_000_000);
  const settings = createSettingsRepo(db);
  if (main) settings.set('telegram_chat_id', main);
  if (admin) settings.set('telegram_admin_chat_id', admin);
  const calls = [];
  const fetch = vi.fn(async (url, init) => {
    calls.push({ chat: JSON.parse(init.body).chat_id, text: JSON.parse(init.body).text, at: clock.now() });
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  });
  const config = { telegramBotToken: token, publicBaseUrl: 'https://x', timezone: 'Asia/Bangkok' };
  const bus = createEventBus();
  const incidents = new Map();
  const add = (inc) => incidents.set(inc.id, { opened_at: OPENED, detail: {}, target: { name: 'S1', roomName: 'R' }, ...inc });
  const notifier = createNotifier({ db, bus, clock, settings, config, logger: silent, incidents: { get: (id) => incidents.get(id) ?? null }, fetch });
  notifier.start();
  const setRule = (key, notify_to) => db.prepare("UPDATE alert_rules SET params = json_set(params, '$.notify_to', ?) WHERE rule_key = ?").run(notify_to, key);
  const rows = () => db.prepare('SELECT * FROM notification_queue ORDER BY id').all();
  return { db, clock, settings, bus, calls, notifier, add, setRule, rows, emit: (id, kind, x = {}) => bus.emit('incident.notify', { incidentId: id, kind, ...x }) };
}

const TEMP = { id: 1, type: 'temp_out_of_range', target_kind: 'sensor', target_id: 1, trigger_value: 27, detail: { direction: 'high' } };
const GW = { id: 2, type: 'gateway_offline', target_kind: 'gateway', target_id: 1, trigger_value: 120, detail: { offlineSince: OPENED - 120000 }, target: { name: 'gw', topic: 'gw' } };
const BAT = { id: 3, type: 'low_battery', target_kind: 'sensor', target_id: 1, trigger_value: 15, detail: {} };

test('with nothing configured the routes are the defaults and each message goes to the right group', async () => {
  const e = setup();
  e.add(TEMP); e.add(GW); e.add(BAT);
  e.emit(1, 'opened'); e.emit(2, 'opened'); e.emit(3, 'opened');
  await e.clock.advance(5000);
  const byText = (needle) => e.calls.filter((c) => c.text.includes(needle)).map((c) => c.chat);
  expect(byText('อุณหภูมิเกินเกณฑ์')).toEqual(['-100']);
  expect(byText('Gateway ขาดการเชื่อมต่อ')).toEqual(['-200']);
  expect(byText('แบตเตอรี่เซนเซอร์ใกล้หมด')).toEqual(['-200']);
  e.notifier.stop();
});

test('"ทั้งสองกลุ่ม" queues one copy per group; "ไม่ส่ง Telegram" queues nothing', async () => {
  const e = setup();
  e.add(TEMP);
  e.setRule('temp_out_of_range', 'both');
  e.emit(1, 'opened');
  await e.clock.advance(5000);
  expect(e.calls.map((c) => c.chat).sort()).toEqual(['-100', '-200']);
  expect(e.calls[0].text).toBe(e.calls[1].text);
  e.setRule('temp_out_of_range', 'none');
  e.emit(1, 'recovered');
  await e.clock.advance(5000);
  expect(e.calls).toHaveLength(2); // the recovery is not sent anywhere either
  expect(e.rows().filter((r) => r.sent_at === null)).toHaveLength(0);
  e.notifier.stop();
});

test('routing fallback: no admin group -> admin-routed messages go to the main group, once (also for "both")', async () => {
  const e = setup({ admin: null });
  e.add(GW); e.add(TEMP);
  e.emit(2, 'opened');
  e.setRule('temp_out_of_range', 'both');
  e.emit(1, 'opened');
  await e.clock.advance(5000);
  expect(e.calls.map((c) => c.chat)).toEqual(['-100', '-100']);
  e.notifier.stop();
});

test('the technician message and the recovery follow the rule\'s destination', async () => {
  const e = setup();
  e.add({ ...GW, state: 'open' });
  e.emit(2, 'technician_requested', { note: 'x', by: 'พี่นุ่น' });
  e.emit(2, 'recovered');
  await e.clock.advance(5000);
  expect(e.calls.map((c) => c.chat)).toEqual(['-200', '-200']);
  expect(e.calls[0].text).toContain('แจ้งช่างแล้ว: Gateway ขาดการเชื่อมต่อ');
  e.notifier.stop();
});

test('the web incident does not depend on the destination (routing only decides the Telegram copy)', () => {
  const e = setup();
  e.add(TEMP);
  e.setRule('temp_out_of_range', 'none');
  expect(() => e.emit(1, 'opened')).not.toThrow();
  expect(e.rows()).toHaveLength(0);
  e.notifier.stop();
});

test('flap throttle works per (target, chat): the same target to two groups keeps one window each', async () => {
  const e = setup();
  e.db.prepare("UPDATE alert_rules SET params = json_set(params, '$.notify_window_min', 10) WHERE rule_key = 'gateway_offline'").run();
  e.setRule('gateway_offline', 'both');
  e.add(GW);
  e.emit(2, 'opened');
  await e.clock.advance(2000);
  expect(e.calls.map((c) => c.chat).sort()).toEqual(['-100', '-200']); // the first message of each window goes out at once
  e.emit(2, 'recovered');
  e.emit(2, 'reopened');
  e.emit(2, 'recovered');
  await e.clock.advance(5000);
  expect(e.calls).toHaveLength(2); // held, in both groups
  await e.clock.advance(10 * 60000);
  expect(e.calls).toHaveLength(4);
  const summaries = e.calls.slice(2);
  expect(summaries.map((c) => c.chat).sort()).toEqual(['-100', '-200']);
  for (const s of summaries) expect(s.text).toContain('สัญญาณไม่นิ่ง');
  // a window that is quiet in ONE group does not hold the other: a different target is not throttled by this one either
  e.notifier.stop();
});

test('queue: the destination survives a restart, old plain rows are main-group rows, a main row never blocks an admin row', async () => {
  const e = setup({ main: null }); // main group not set: its rows wait, the admin rows still go out
  e.notifier.stop(); // only the sender created below works the queue
  e.db.prepare('INSERT INTO notification_queue(incident_id, text, created_at, attempts, next_attempt_at) VALUES (1, ?, 1, 0, 1)').run('old row'); // pre-g7 row = main
  const queue = createNotificationQueue({ db: e.db, clock: e.clock });
  queue.enqueue(2, 'for admins', 'admin');
  expect(queue.nextDue((d) => d === 'admin')).toMatchObject({ text: 'for admins', dest: 'admin' });
  expect(queue.nextDue()).toMatchObject({ text: 'old row', dest: 'main' });
  const sender = createTelegramSender({ queue, settings: e.settings, config: { telegramBotToken: 'T' }, clock: e.clock, fetch: async (u, i) => { e.calls.push({ chat: JSON.parse(i.body).chat_id, text: JSON.parse(i.body).text }); return { ok: true, status: 200, json: async () => ({}) }; }, logger: silent });
  sender.start();
  await e.clock.advance(3000);
  expect(e.calls).toEqual([{ chat: '-200', text: 'for admins' }]);
  expect(queue.pendingCount()).toBe(1); // the main row is still waiting for a main group
  e.notifier.stop();
});

test('sendTest targets one group and never falls back (a test of the admin group must test the admin group)', async () => {
  const e = setup({ admin: null });
  expect(await e.notifier.sender.sendTest('admin')).toEqual({ ok: false, error: 'chat_id_missing' });
  expect((await e.notifier.sender.sendTest('main')).ok).toBe(true);
  expect(e.calls[0].chat).toBe('-100');
  const f = setup();
  const r = await f.notifier.sender.sendTest('admin');
  expect(r.ok).toBe(true);
  expect(f.calls[0].chat).toBe('-200');
  expect(f.calls[0].text).toContain('กลุ่มผู้ดูแลระบบ');
  expect(chatsOf(f.settings)).toEqual({ main: '-100', admin: '-200' });
  e.notifier.stop(); f.notifier.stop();
});
