import { test, expect, vi } from 'vitest';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { createEventBus } from '../../../src/core/eventBus.js';
import { createFakeClock } from '../../../src/core/clock.js';
import { createSettingsRepo } from '../../../src/modules/settings/repo.js';
import { createDevicesRepo } from '../../../src/modules/devices/repo.js';
import { createIncidentsService } from '../../../src/modules/incidents/service.js';
import { createNotifier } from '../../../src/modules/notifier/index.js';
import { createDailySummary, LATE_LIMIT_MS } from '../../../src/modules/notifier/dailySummary.js';

// g7-telegram-wording part 3: the daily summary.
const silent = { info() {}, warn() {}, error() {}, debug() {} };
const bkk = (d, h, m = 0) => Date.UTC(2026, 10, d, h - 7, m); // Bangkok clock time on 2026-11-<d>; the 20th is a Friday, the 23rd a Monday
const CONFIG = { telegramBotToken: 'T', publicBaseUrl: 'http://192.168.137.1:5173', timezone: 'Asia/Bangkok' };

function setup({ start = bkk(20, 22, 0), db } = {}) {
  if (!db) { db = openDb(':memory:'); runMigrations(db); }
  const clock = createFakeClock(start);
  const bus = createEventBus();
  const settings = createSettingsRepo(db);
  const devices = createDevicesRepo(db, { clock });
  const incidents = createIncidentsService({ db, bus, clock });
  const calls = [];
  const fetch = vi.fn(async (url, init) => {
    const b = JSON.parse(init.body);
    calls.push({ chat: b.chat_id, text: b.text });
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  });
  const make = () => createNotifier({ db, bus, clock, settings, config: CONFIG, logger: silent, incidents, fetch });
  const queued = () => db.prepare('SELECT text FROM notification_queue WHERE incident_id IS NULL ORDER BY id').all().map((r) => r.text);
  return { db, clock, bus, settings, devices, incidents, calls, make, queued };
}

function addSensor(e, name = 'โต๊ะกลาง', mac = 'a4c1384167e1') {
  const s = e.devices.ensureSensor({ mac, gatewayId: e.devices.touchGateway('gw').id, label: name });
  e.devices.updateSensor(s.id, { roomId: 1, state: 'active' });
  return s;
}
const minute = (e, sensorId, ts, avg) => e.db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, samples) VALUES (?, ?, ?, ?, ?, 6)').run(ts, sensorId, avg, avg, avg);
// every minute of 08:00–20:00 of day d with `temp`, except those in `skip(minuteIndex)`
function fillDay(e, sensorId, d, temp, { skip = () => false, hot = () => null } = {}) {
  const t0 = bkk(d, 8);
  for (let i = 0; i < 12 * 60; i++) if (!skip(i)) minute(e, sensorId, t0 + i * 60000, hot(i) ?? temp);
}

test('off by default: nothing is sent at 23:05', async () => {
  const e = setup();
  const n = e.make();
  n.start();
  await e.clock.advance(4 * 3600_000);
  expect(e.queued()).toHaveLength(0);
  expect(e.settings.get('telegram_summary_last_day')).toBeUndefined();
  n.stop();
});

test('enabled: ONE message at the chosen time (Bangkok), remembered per day', async () => {
  const e = setup({ start: bkk(20, 22, 0) });
  e.settings.set('telegram_chat_id', '-100');
  e.settings.setMany({ telegram_summary_enabled: true, telegram_summary_time: '23:05' });
  const n = e.make();
  n.start();
  await e.clock.advance(60 * 60_000 - 5 * 60_000); // 22:55
  expect(e.queued()).toHaveLength(0);
  await e.clock.advance(11 * 60_000); // 23:06
  expect(e.queued()).toHaveLength(1);
  expect(e.settings.get('telegram_summary_last_day')).toBe('2026-11-20');
  await e.clock.advance(20 * 60_000); // still the same evening: not again
  expect(e.queued()).toHaveLength(1);
  // the next day at its time: the next message
  await e.clock.advance(24 * 3600_000);
  expect(e.queued()).toHaveLength(2);
  expect(e.settings.get('telegram_summary_last_day')).toBe('2026-11-21');
  n.stop();
});

test('no duplicate after a restart on the same day', async () => {
  const e = setup({ start: bkk(20, 23, 0) });
  e.settings.setMany({ telegram_summary_enabled: true, telegram_summary_time: '23:05' });
  const a = e.make();
  a.start();
  await e.clock.advance(6 * 60_000);
  expect(e.queued()).toHaveLength(1);
  a.stop();
  // the server restarts at 23:10 (a new notifier on the same database): the day is already sent
  const b = e.make();
  b.start();
  await e.clock.advance(10 * 60_000);
  expect(e.queued()).toHaveLength(1);
  b.stop();
});

test('a restart BEFORE the time still sends it once, when the time comes', async () => {
  const e = setup({ start: bkk(20, 22, 50) });
  e.settings.setMany({ telegram_summary_enabled: true, telegram_summary_time: '23:05' });
  const a = e.make(); a.start(); a.stop(); // restarted before 23:05
  const b = e.make(); b.start();
  await e.clock.advance(20 * 60_000);
  expect(e.queued()).toHaveLength(1);
  b.stop();
});

test('no late summary: a server that was off at the time sends nothing next morning (or after the grace period)', async () => {
  const e = setup({ start: bkk(21, 7, 0) }); // came back at 07:00 next day; yesterday's 23:05 was missed
  e.settings.setMany({ telegram_summary_enabled: true, telegram_summary_time: '23:05', telegram_summary_last_day: '2026-11-19' });
  const n = e.make();
  n.start();
  await e.clock.advance(15 * 3600_000); // until 22:00
  expect(e.queued()).toHaveLength(0);
  await e.clock.advance(66 * 60_000); // 23:06 the same evening: today's own time arrives, once
  expect(e.queued()).toHaveLength(1);
  n.stop();
  // back at 23:40 (later than the grace period after 23:05) -> not sent
  expect(LATE_LIMIT_MS).toBeLessThan(35 * 60_000);
  const f = setup({ start: bkk(20, 23, 40) });
  f.settings.setMany({ telegram_summary_enabled: true, telegram_summary_time: '23:05' });
  const m = f.make(); m.start();
  await f.clock.advance(10 * 60_000);
  expect(f.queued()).toHaveLength(0);
  m.stop();
});

test('turning it on after the time has passed waits for tomorrow', async () => {
  const e = setup({ start: bkk(20, 23, 50) });
  const n = e.make(); n.start();
  e.settings.set('telegram_summary_enabled', true);
  await e.clock.advance(10 * 60_000);
  expect(e.queued()).toHaveLength(0);
  n.stop();
});

test('destination: main / admin / both, admin without an admin group goes to the main group once', async () => {
  const run = async (to, chats) => {
    const e = setup({ start: bkk(20, 23, 0) });
    for (const [k, v] of Object.entries(chats)) e.settings.set(k, v);
    e.settings.setMany({ telegram_summary_enabled: true, telegram_summary_time: '23:05', telegram_summary_to: to });
    const n = e.make(); n.start();
    await e.clock.advance(8 * 60_000);
    n.stop();
    return e.calls.map((c) => c.chat).sort();
  };
  const both = { telegram_chat_id: '-1', telegram_admin_chat_id: '-2' };
  expect(await run('main', both)).toEqual(['-1']);
  expect(await run('admin', both)).toEqual(['-2']);
  expect(await run('both', both)).toEqual(['-1', '-2']);
  expect(await run('admin', { telegram_chat_id: '-1' })).toEqual(['-1']);
  expect(await run('both', { telegram_chat_id: '-1' })).toEqual(['-1']);
});

test('a quiet day is ONE short line with the data coverage', async () => {
  const e = setup();
  const s = addSensor(e);
  fillDay(e, s.id, 20, 22.5);
  const text = createDailySummary({ db: e.db, clock: e.clock, settings: e.settings, config: CONFIG, queue: null, sender: null, incidents: e.incidents }).build(bkk(20, 23, 5));
  expect(text).toBe('📊 วันนี้ไม่มีเหตุการณ์ · ข้อมูลครบ 100%');
});

test('a busy day: incidents by heading, minutes out of range per sensor (only > 0), gateway downtime, gaps, batteries, coverage, link', async () => {
  const e = setup({ start: bkk(20, 23, 5) });
  const a = addSensor(e, 'LYWSD034167e1(ฝั่งประตูเล็ก)', 'a4c1384167e1');
  const b = addSensor(e, 'ตัวที่เงียบ', 'a4c1384167e2');
  e.db.prepare("UPDATE settings SET value = '18' WHERE key = 'temp_min'").run();
  e.db.prepare("UPDATE settings SET value = '26' WHERE key = 'temp_max'").run();
  // sensor A: 08:00–20:00, 23 minutes above 26 °C; sensor B: only the first 3 hours (25% of the day)
  fillDay(e, a.id, 20, 22.5, { hot: (i) => (i >= 300 && i < 323 ? 26.8 : null) });
  fillDay(e, b.id, 20, 22.5, { skip: (i) => i >= 180 });
  e.db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp, humidity, battery, rssi) VALUES (?, ?, 22, 22, 50, 12, -60)').run(bkk(20, 19), b.id);
  // incidents of the day (2 hot, 1 offline) and one yesterday (must not count)
  const sig = (type, id, over = {}) => e.bus.emit('rule.signal', { ruleKey: type, targetKind: 'sensor', targetId: id, signal: 'trigger', value: 27, detail: {}, ...over });
  const svc = e.incidents; svc.start();
  sig('temp_out_of_range', a.id, { detail: { direction: 'high' } });
  e.db.prepare("UPDATE incidents SET opened_at = ?, closed_at = ?, state = 'auto_resolved'").run(bkk(20, 13), bkk(20, 13, 23));
  sig('temp_out_of_range', a.id, { detail: { direction: 'high' } });
  e.db.prepare("UPDATE incidents SET opened_at = ?, closed_at = ?, state = 'auto_resolved' WHERE id = 2").run(bkk(20, 15), bkk(20, 15, 10));
  sig('sensor_offline', b.id, { value: 300, detail: { offlineSince: bkk(20, 11) } });
  e.db.prepare("UPDATE incidents SET opened_at = ? WHERE id = 3").run(bkk(20, 11, 5));
  sig('temp_out_of_range', a.id);
  e.db.prepare("UPDATE incidents SET opened_at = ? WHERE id = 4").run(bkk(19, 15));
  const gw = e.db.prepare('SELECT id FROM gateways LIMIT 1').get().id;
  e.bus.emit('rule.signal', { ruleKey: 'gateway_offline', targetKind: 'gateway', targetId: gw, signal: 'trigger', value: 120, detail: { offlineSince: bkk(20, 9) } });
  e.db.prepare("UPDATE incidents SET opened_at = ?, closed_at = ?, state = 'auto_resolved' WHERE id = 5").run(bkk(20, 9, 2), bkk(20, 9, 5));
  const text = createDailySummary({ db: e.db, clock: e.clock, settings: e.settings, config: CONFIG, queue: null, sender: null, incidents: svc }).build(bkk(20, 23, 5));
  const lines = text.split('\n');
  expect(lines[0]).toBe('📊 สรุปประจำวัน 20 พ.ย. 2569');
  expect(lines).toContain('ศูนย์: ITSC Corner Co-Working');
  expect(lines).toContain('เหตุการณ์วันนี้: 3 เรื่อง');
  expect(lines).toContain('• อุณหภูมิเกินเกณฑ์ 2 เรื่อง');
  expect(lines).toContain('• เซนเซอร์ไม่ส่งข้อมูล 1 เรื่อง');
  expect(lines).toContain('• LYWSD034167e1(ฝั่งประตูเล็ก): 23 นาที'); // only minutes out of range, only the sensor that had some
  expect(text).not.toContain('• ตัวที่เงียบ: 0');
  expect(lines).toContain('• ตัวที่เงียบ: ครบ 25%');
  expect(lines).toContain('• ตัวที่เงียบ: 12%'); // low battery
  expect(lines).toContain('ข้อมูลครบ 63%'); // (720 + 180) / (2 x 720)
  expect(lines).toContain('Gateway ขาดการเชื่อมต่อ: 1 ครั้ง รวม 5 นาที');
  expect(lines.at(-1)).toBe(`ดูเหตุการณ์ของวันนี้: http://192.168.137.1:5173/incidents?state=all&from=${bkk(20, 0)}&to=${bkk(21, 0) - 1}`);
  expect(text).not.toMatch(/ความมั่นใจ|undefined|null|NaN/);
});

test('sendNow sends today\'s summary at once to the chosen group, reports failures, and does not use up the day', async () => {
  const e = setup({ start: bkk(20, 14, 0) });
  e.settings.setMany({ telegram_chat_id: '-1', telegram_admin_chat_id: '-2', telegram_summary_to: 'both' });
  const n = e.make();
  const r = await n.summary.sendNow();
  expect(r).toMatchObject({ ok: true, sent: 2 });
  expect(e.calls.map((c) => c.chat).sort()).toEqual(['-1', '-2']);
  expect(r.text).toContain('วันนี้ไม่มีเหตุการณ์');
  expect(e.settings.get('telegram_summary_last_day')).toBeUndefined();
  const none = setup({ start: bkk(20, 14, 0) });
  expect(await none.make().summary.sendNow()).toMatchObject({ ok: false, error: 'chat_id_missing', sent: 0 });
});

// review fix: an old temperature incident that does not say which side it was on is placed by what the sensor measured,
// so the summary never lists "อุณหภูมินอกเกณฑ์" next to "อุณหภูมิเกินเกณฑ์" as if they were two different things
test('old temperature incidents without a direction are counted under เกินเกณฑ์ / ต่ำกว่าเกณฑ์ from the readings', () => {
  const e = setup({ start: bkk(20, 23, 5) });
  const a = addSensor(e);
  e.db.prepare("UPDATE settings SET value = '18' WHERE key = 'temp_min'").run();
  e.db.prepare("UPDATE settings SET value = '26' WHERE key = 'temp_max'").run();
  e.incidents.start();
  const sig = (value) => e.bus.emit('rule.signal', { ruleKey: 'temp_out_of_range', targetKind: 'sensor', targetId: a.id, signal: 'trigger', value, detail: {} });
  // trigger values inside the limits (limits were changed since): direction unknown from the value alone
  for (let i = 0; i < 3; i++) { sig(22); e.db.prepare("UPDATE incidents SET state = 'auto_resolved', closed_at = opened_at + 1000, detail = NULL").run(); } // one at a time: an open incident absorbs a repeat
  const at = [[13, 0, 13, 30], [15, 0, 15, 30], [17, 0, 17, 30]];
  at.forEach(([h, m, h2, m2], i) => e.db.prepare("UPDATE incidents SET opened_at = ?, closed_at = ?, state = 'auto_resolved' WHERE id = ?").run(bkk(20, h, m), bkk(20, h2, m2), i + 1));
  minute(e, a.id, bkk(20, 13, 10), 27.2); // incident 1 went above
  minute(e, a.id, bkk(20, 15, 10), 16.4); // incident 2 went below
  minute(e, a.id, bkk(20, 17, 10), 22.0); // incident 3: nothing in the readings tells; the value 22 is nearer the middle -> still one of the two headings
  const text = createDailySummary({ db: e.db, clock: e.clock, settings: e.settings, config: CONFIG, queue: null, sender: null, incidents: e.incidents }).build(bkk(20, 23, 5));
  expect(text).not.toContain('อุณหภูมินอกเกณฑ์ ');
  expect(text).toMatch(/• อุณหภูมิเกินเกณฑ์ [12] เรื่อง/);
  expect(text).toContain('• อุณหภูมิต่ำกว่าเกณฑ์ 1 เรื่อง');
});
