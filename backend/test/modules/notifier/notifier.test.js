import { test, expect, vi } from 'vitest';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { createEventBus } from '../../../src/core/eventBus.js';
import { createFakeClock } from '../../../src/core/clock.js';
import { createSettingsRepo } from '../../../src/modules/settings/repo.js';
import { createNotificationQueue } from '../../../src/modules/notifier/queue.js';
import { createTelegramSender } from '../../../src/modules/notifier/telegram.js';
import { createNotifier } from '../../../src/modules/notifier/index.js';
import { formatIncidentMessage } from '../../../src/modules/notifier/format.js';

const silent = { info() {}, warn() {}, error() {}, debug() {} };
const OPENED = Date.UTC(2026, 10, 3, 7, 5, 0); // 14:05 Bangkok

test('opened message matches the template exactly', () => {
  const inc = { id: 7, type: 'temp_out_of_range', target_kind: 'sensor', trigger_value: 27.34, opened_at: OPENED, detail: null };
  const text = formatIncidentMessage(inc, { name: 'โต๊ะกลาง', roomName: 'ITSC Corner Co-Working' }, 'opened', { baseUrl: 'https://itsc.example/', timezone: 'Asia/Bangkok' });
  expect(text).toBe([
    '🔴 อุณหภูมินอกเกณฑ์',
    'ศูนย์: ITSC Corner Co-Working',
    'เซนเซอร์: โต๊ะกลาง',
    'ค่า: 27.3 °C',
    'สถานะ: เปิดอยู่',
    'เวลา: 3/11/2569 14:05',
    'ดูรายละเอียด: https://itsc.example/incidents/7',
  ].join('\n'));
});

test('g1 part 4: the recovery message shows the value it came back with and the opening value (stf01 #45: not "ค่า: 26.1 °C")', () => {
  const inc = { id: 45, type: 'temp_out_of_range', target_kind: 'sensor', trigger_value: 26.14, opened_at: OPENED, closed_at: OPENED + 600000, detail: { clearValue: 25.83 } };
  const t = formatIncidentMessage(inc, { name: 'ประตูเล็ก', roomName: 'R' }, 'recovered', { baseUrl: 'https://x', timezone: 'Asia/Bangkok' });
  expect(t.split('\n')).toContain('ค่าตอนกลับสู่ปกติ: 25.8 °C (ตอนเปิด 26.1 °C)');
  expect(t).not.toMatch(/^ค่า: /m);
  const bat = { id: 46, type: 'low_battery', target_kind: 'sensor', trigger_value: 14.6, opened_at: OPENED, closed_at: OPENED + 600000, detail: { clearValue: 96 } };
  expect(formatIncidentMessage(bat, { name: 'S', roomName: 'R' }, 'recovered', { baseUrl: 'https://x' })).toContain('ค่าตอนกลับสู่ปกติ: 96 % (ตอนเปิด 15 %)');
  // an incident closed before the clear value was recorded: say it is the opening value, never pretend it is current
  const old = { ...inc, detail: null };
  expect(formatIncidentMessage(old, { name: 'S', roomName: 'R' }, 'recovered', { baseUrl: 'https://x' })).toContain('ค่าตอนเปิด: 26.1 °C');
  // opening / reminder messages are unchanged
  expect(formatIncidentMessage(inc, { name: 'S', roomName: 'R' }, 'opened', { baseUrl: 'https://x' })).toContain('ค่า: 26.1 °C');
});

test('recovered/reminder icons, AC estimate value (~, no confidence %) and zone codes', () => {
  const inc = {
    id: 9, type: 'ac_zone_hotter', target_kind: 'ac_zone', trigger_value: 28, opened_at: OPENED, closed_at: OPENED + 3600000,
    detail: { codes: 'AC-2–AC-3', confidence: 0.704 },
  };
  const t = formatIncidentMessage(inc, { name: 'AC-2', roomName: 'R' }, 'recovered', { baseUrl: 'https://x', timezone: 'Asia/Bangkok' });
  expect(t.split('\n')).toEqual([
    '🟢 กลับสู่ปกติ: โซนแอร์ร้อนกว่าโซนอื่น',
    'ศูนย์: R',
    'โซนแอร์: AC-2–AC-3',
    'ค่าประมาณ: ~28.0 °C (จากเซนเซอร์ใกล้เคียง)',
    'สถานะ: กลับสู่ปกติ',
    'เวลา: 3/11/2569 15:05',
    'ดูรายละเอียด: https://x/incidents/9',
  ]);
  expect(formatIncidentMessage(inc, null, 'reminder', { baseUrl: 'https://x' })).toMatch(/^🔁 /);
});

test('every AC rule message shows the value as an estimate and never a percentage', () => {
  for (const type of ['ac_zone_hotter', 'ac_baseline_dev', 'ac_slow_cooldown']) {
    const inc = { id: 3, type, target_kind: 'ac', trigger_value: 24.24, opened_at: OPENED, detail: { codes: 'AC-1', confidence: 0.5 } };
    const t = formatIncidentMessage(inc, { name: 'AC-1', roomName: 'R' }, 'opened', { baseUrl: 'https://x' });
    expect(t).toContain('ค่าประมาณ: ~24.2 °C (จากเซนเซอร์ใกล้เคียง)');
    expect(t).not.toMatch(/ค่า: /);
    expect(t).not.toMatch(/%|ความมั่นใจ/);
  }
  const noValue = { id: 4, type: 'ac_zone_hotter', target_kind: 'ac', trigger_value: null, opened_at: OPENED, detail: {} };
  expect(formatIncidentMessage(noValue, null, 'opened', { baseUrl: 'https://x' })).toContain('ค่าประมาณ: ~ ข้อมูลไม่พอ');
});

function setup(opts = {}) {
  const token = 'token' in opts ? opts.token : 'T0KEN';
  const chat = 'chat' in opts ? opts.chat : '-100123';
  const db = openDb(':memory:');
  runMigrations(db);
  const clock = createFakeClock(1_000_000);
  const settings = createSettingsRepo(db);
  if (chat) settings.set('telegram_chat_id', chat);
  const queue = createNotificationQueue({ db, clock });
  const calls = [];
  const responses = [];
  const fetch = vi.fn(async (url, init) => {
    calls.push({ url, init, at: clock.now() });
    const r = responses.shift() ?? { status: 200, body: { ok: true } };
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
  });
  const sender = createTelegramSender({ queue, settings, config: { telegramBotToken: token }, clock, fetch, logger: silent });
  return { db, clock, settings, queue, sender, fetch, calls, responses };
}

test('sends to the Bot API with chat_id/text and marks the row sent', async () => {
  const e = setup();
  e.queue.enqueue(1, 'สวัสดี');
  e.sender.start();
  await e.clock.advance(1000);
  expect(e.calls).toHaveLength(1);
  expect(e.calls[0].url).toBe('https://api.telegram.org/botT0KEN/sendMessage');
  expect(JSON.parse(e.calls[0].init.body)).toEqual({ chat_id: '-100123', text: 'สวัสดี', disable_web_page_preview: true });
  expect(e.queue.pendingCount()).toBe(0);
});

test('429 with retry_after=7 waits, keeps the row, then delivers (Review Focus 3)', async () => {
  const e = setup();
  e.responses.push({ status: 429, body: { ok: false, parameters: { retry_after: 7 } } });
  e.queue.enqueue(1, 'x');
  e.sender.start();
  await e.clock.advance(1000); // first attempt at t=1s, rate limited
  expect(e.calls).toHaveLength(1);
  expect(e.queue.pendingCount()).toBe(1);
  await e.clock.advance(6000); // t=7s: still inside the 7 s pause
  expect(e.calls).toHaveLength(1);
  await e.clock.advance(1000); // t=8s
  expect(e.calls).toHaveLength(2);
  expect(e.calls[1].at - e.calls[0].at).toBeGreaterThanOrEqual(7000);
  expect(e.queue.pendingCount()).toBe(0);
});

test('5xx and network errors back off exponentially and keep the message', async () => {
  const e = setup();
  e.responses.push({ status: 502, body: null });
  e.queue.enqueue(1, 'x');
  e.sender.start();
  await e.clock.advance(1000);
  expect(e.queue.pendingCount()).toBe(1);
  await e.clock.advance(4000); // backoff 5 s for attempts=0
  expect(e.calls).toHaveLength(1);
  await e.clock.advance(1000);
  expect(e.calls).toHaveLength(2);
  expect(e.queue.pendingCount()).toBe(0);

  const f = setup();
  f.fetch.mockRejectedValueOnce(new Error('ECONNRESET'));
  f.queue.enqueue(1, 'y');
  f.sender.start();
  await f.clock.advance(1000);
  expect(f.queue.pendingCount()).toBe(1);
});

test('other 4xx drops the message so the queue is not blocked', async () => {
  const e = setup();
  e.responses.push({ status: 400, body: { ok: false, description: 'chat not found' } });
  e.queue.enqueue(1, 'x');
  e.sender.start();
  await e.clock.advance(1000);
  expect(e.queue.pendingCount()).toBe(0);
});

test('rate limit: 25 queued messages, at most 20 in the first 60 s, 1 per second', async () => {
  const e = setup();
  for (let i = 0; i < 25; i++) e.queue.enqueue(i + 1, `m${i}`);
  e.sender.start();
  await e.clock.advance(59000);
  expect(e.calls.length).toBe(20);
  for (let i = 1; i < e.calls.length; i++) expect(e.calls[i].at - e.calls[i - 1].at).toBeGreaterThanOrEqual(1000);
  await e.clock.advance(30000);
  expect(e.calls.length).toBe(25);
});

test('without token or chat id nothing is sent and the queue stays pending', async () => {
  for (const opts of [{ token: undefined }, { chat: null }]) {
    const e = setup(opts);
    e.queue.enqueue(1, 'x');
    e.sender.start();
    await e.clock.advance(10000);
    expect(e.calls).toHaveLength(0);
    expect(e.queue.pendingCount()).toBe(1);
  }
});

test('queued rows survive a restart (new queue/sender on the same db)', async () => {
  const e = setup();
  e.queue.enqueue(1, 'persist');
  const queue2 = createNotificationQueue({ db: e.db, clock: e.clock });
  const sender2 = createTelegramSender({ queue: queue2, settings: e.settings, config: { telegramBotToken: 'T' }, clock: e.clock, fetch: e.fetch, logger: silent });
  sender2.start();
  await e.clock.advance(1000);
  expect(e.calls).toHaveLength(1);
  expect(JSON.parse(e.calls[0].init.body).text).toBe('persist');
});

test('sendTest reports success, failure and missing config without leaking the token', async () => {
  const e = setup();
  expect(await e.sender.sendTest()).toEqual({ ok: true });
  e.responses.push({ status: 401, body: { ok: false, description: 'Unauthorized' } });
  expect(await e.sender.sendTest()).toEqual({ ok: false, error: 'Unauthorized' });
  e.fetch.mockRejectedValueOnce(new Error('boom T0KEN'));
  const r = await e.sender.sendTest();
  expect(r).toEqual({ ok: false, error: 'network_error' });
  expect(await setup({ token: undefined }).sender.sendTest()).toEqual({ ok: false, error: 'token_missing' });
  expect(await setup({ chat: null }).sender.sendTest()).toEqual({ ok: false, error: 'chat_id_missing' });
});

test('g1 part 2: the Telegram test message warns when the links point to localhost, and only then', async () => {
  const sendTest = async (publicBaseUrl) => {
    const e = setup();
    const sender = createTelegramSender({ queue: e.queue, settings: e.settings, config: { telegramBotToken: 'T0KEN', publicBaseUrl }, clock: e.clock, fetch: e.fetch, logger: silent });
    await sender.sendTest();
    return JSON.parse(e.calls[0].init.body).text;
  };
  const local = await sendTest('http://localhost:5173');
  expect(local).toContain('ทดสอบการแจ้งเตือน');
  expect(local).toMatch(/localhost.*มือถือ|มือถือ.*PUBLIC_BASE_URL/s);
  expect(await sendTest('http://192.168.137.1:5173')).toBe('✅ ทดสอบการแจ้งเตือน ITSC Temperature Monitoring');
});

test('createNotifier turns incident.notify into a queued formatted message', () => {
  const e = setup();
  const bus = createEventBus();
  const inc = { id: 3, type: 'low_battery', target_kind: 'sensor', trigger_value: 15, opened_at: OPENED, detail: {}, target: { name: 'S1', roomName: 'R' } };
  const notifier = createNotifier({
    db: e.db, bus, clock: e.clock, settings: e.settings, config: { telegramBotToken: 'T', publicBaseUrl: 'https://x', timezone: 'Asia/Bangkok' },
    logger: silent, incidents: { get: (id) => (id === 3 ? inc : null) }, fetch: e.fetch,
  });
  notifier.start();
  bus.emit('incident.notify', { incidentId: 3, kind: 'opened' });
  bus.emit('incident.notify', { incidentId: 99, kind: 'opened' });
  expect(notifier.queue.pendingCount()).toBe(1);
  expect(notifier.queue.nextDue().text).toContain('แบตเตอรี่เซนเซอร์ต่ำ');
  notifier.stop();
});

// ---- t17-system-status: the status page shows the last successful send and the last error ----
test('sender.status() starts empty, records the last success time and clears the error on success', async () => {
  const e = setup();
  expect(e.sender.status()).toEqual({ lastSentAt: null, lastError: null });
  e.queue.enqueue(1, 'a');
  e.sender.start();
  await e.clock.advance(1000);
  expect(e.sender.status()).toEqual({ lastSentAt: 1_001_000, lastError: null });
});

test('sender.status() keeps the time and a short reason of the last failure (5xx, network, rejected, rate limit)', async () => {
  const e = setup();
  e.responses.push({ status: 502, body: null });
  e.queue.enqueue(1, 'a');
  e.sender.start();
  await e.clock.advance(1000);
  expect(e.sender.status().lastError).toEqual({ at: 1_001_000, reason: 'http_502' });
  await e.clock.advance(5000); // retry succeeds → error cleared
  expect(e.sender.status().lastError).toBeNull();
  expect(e.sender.status().lastSentAt).not.toBeNull();

  const f = setup();
  f.fetch.mockRejectedValueOnce(new Error('ECONNRESET T0KEN'));
  f.queue.enqueue(1, 'y');
  f.sender.start();
  await f.clock.advance(1000);
  expect(f.sender.status().lastError.reason).toBe('network_error');
  expect(JSON.stringify(f.sender.status())).not.toContain('T0KEN');

  const g = setup();
  g.responses.push({ status: 400, body: { ok: false, description: 'Bad Request: chat not found' } });
  g.queue.enqueue(1, 'z');
  g.sender.start();
  await g.clock.advance(1000);
  expect(g.sender.status().lastError.reason).toBe('Bad Request: chat not found');

  const h = setup();
  h.responses.push({ status: 429, body: { ok: false, parameters: { retry_after: 7 } } });
  h.queue.enqueue(1, 'w');
  h.sender.start();
  await h.clock.advance(1000);
  expect(h.sender.status().lastError.reason).toBe('rate_limited');
});

test('sendTest also updates status() (success and failure)', async () => {
  const e = setup();
  e.responses.push({ status: 401, body: { ok: false, description: 'Unauthorized' } });
  await e.sender.sendTest();
  expect(e.sender.status().lastError).toMatchObject({ reason: 'Unauthorized' });
  await e.sender.sendTest();
  expect(e.sender.status()).toEqual({ lastSentAt: e.clock.now(), lastError: null });
});

// ---- t17 fix: after a restart the last successful send comes from the queue table, not from memory ----
test('sender.status().lastSentAt falls back to the newest sent_at in the queue after a restart', async () => {
  const e = setup();
  e.queue.enqueue(1, 'a');
  e.sender.start();
  await e.clock.advance(1000);
  const sentAt = e.sender.status().lastSentAt;
  expect(sentAt).not.toBeNull();
  e.sender.stop();
  // a "restarted" process: new sender over the same DB, nothing sent in memory yet
  const fresh = createTelegramSender({ queue: e.queue, settings: e.settings, config: { telegramBotToken: 'T0KEN' }, clock: e.clock, fetch: e.fetch, logger: silent });
  expect(fresh.status()).toEqual({ lastSentAt: sentAt, lastError: null });
});

test('queue.lastSentAt() is null for an empty queue and ignores unsent rows', () => {
  const e = setup();
  expect(e.queue.lastSentAt()).toBeNull();
  e.queue.enqueue(1, 'pending');
  expect(e.queue.lastSentAt()).toBeNull();
});

test('แจ้งช่าง message: title, target, the staff note and the link; never a confidence %', () => {
  const inc = { id: 12, type: 'sensor_offline', target_kind: 'sensor', trigger_value: 600, opened_at: OPENED, detail: null };
  const text = formatIncidentMessage(inc, { name: 'โต๊ะกลาง', roomName: 'ITSC Corner Co-Working' }, 'technician_requested', { baseUrl: 'https://itsc.example', timezone: 'Asia/Bangkok', note: 'ช่วยเช็คแบตเตอรี่', now: OPENED + 600000 });
  expect(text.split('\n')[0]).toBe('🛠 แจ้งช่าง: เซนเซอร์หยุดส่งข้อมูล');
  expect(text).toContain('ศูนย์: ITSC Corner Co-Working');
  expect(text).toContain('เซนเซอร์: โต๊ะกลาง');
  expect(text).toContain('หมายเหตุ: ช่วยเช็คแบตเตอรี่');
  expect(text).toContain('สถานะ: แจ้งช่างแล้ว');
  expect(text).toContain('เวลา: 3/11/2569 14:15');
  expect(text).toContain('ดูรายละเอียด: https://itsc.example/incidents/12');
  expect(text).not.toContain('%');
  expect(formatIncidentMessage(inc, { name: 'x' }, 'technician_requested', { baseUrl: 'https://x' })).not.toContain('หมายเหตุ');
});

test('แจ้งช่าง on an offline incident is queued at once: the flap throttle must not hold it back', () => {
  const e = setup();
  const bus = createEventBus();
  const inc = { id: 5, type: 'sensor_offline', target_kind: 'sensor', target_id: 1, trigger_value: 600, opened_at: OPENED, detail: {}, target: { name: 'S1', roomName: 'R' } };
  e.db.prepare("UPDATE alert_rules SET params = json_set(params, '$.notify_window_min', 10) WHERE rule_key = 'sensor_offline'").run();
  const notifier = createNotifier({
    db: e.db, bus, clock: e.clock, settings: e.settings, config: { telegramBotToken: 'T', publicBaseUrl: 'https://x', timezone: 'Asia/Bangkok' },
    logger: silent, incidents: { get: () => inc }, fetch: e.fetch,
  });
  notifier.start();
  bus.emit('incident.notify', { incidentId: 5, kind: 'opened' });
  bus.emit('incident.notify', { incidentId: 5, kind: 'technician_requested', note: 'โทรแล้ว' });
  expect(notifier.queue.pendingCount()).toBe(2);
  notifier.stop();
});

test('g4: a never-reported sensor incident says "ยังไม่เคยส่งข้อมูลมาแล้ว N นาที" in Telegram, not "ออฟไลน์มาแล้ว"', () => {
  const inc = { id: 30, type: 'sensor_offline', target_kind: 'sensor', trigger_value: 4000, opened_at: OPENED, detail: { offlineSince: OPENED - 3_600_000, neverReported: true } };
  const opened = formatIncidentMessage(inc, { name: 'โต๊ะใหม่', roomName: 'R' }, 'opened', { baseUrl: 'https://x', now: OPENED });
  expect(opened).toContain('ยังไม่เคยส่งข้อมูลมาแล้ว');
  expect(opened).not.toContain('ออฟไลน์มาแล้ว');
  const reminder = formatIncidentMessage(inc, { name: 'โต๊ะใหม่' }, 'reminder', { baseUrl: 'https://x', now: OPENED + 600_000 });
  expect(reminder).toContain('ยังไม่เคยส่งข้อมูลมาแล้ว 1 ชม. 10 นาที');
});

test('g4b: the Telegram title of a never-reported sensor incident says "เซนเซอร์ยังไม่เคยส่งข้อมูล"', () => {
  const inc = { id: 31, type: 'sensor_offline', target_kind: 'sensor', trigger_value: 4000, opened_at: OPENED, detail: { offlineSince: OPENED - 3_600_000, neverReported: true } };
  const first = (kind) => formatIncidentMessage(inc, { name: 'โต๊ะใหม่', roomName: 'R' }, kind, { baseUrl: 'https://x', now: OPENED }).split('\n')[0];
  expect(first('opened')).toBe('🔴 เซนเซอร์ยังไม่เคยส่งข้อมูล');
  expect(first('technician_requested')).toContain('แจ้งช่าง: เซนเซอร์ยังไม่เคยส่งข้อมูล');
  expect(first('recovered')).toContain('เซนเซอร์เริ่มส่งข้อมูลแล้ว'); // it has just reported: not "กลับสู่ปกติ: ยังไม่เคยส่งข้อมูล"
  expect(first('recovered')).not.toContain('ยังไม่เคยส่งข้อมูล');
  expect(formatIncidentMessage({ ...inc, detail: { offlineSince: OPENED } }, { name: 'x' }, 'recovered', { baseUrl: 'https://x', now: OPENED }).split('\n')[0]).toContain('กลับสู่ปกติ: เซนเซอร์หยุดส่งข้อมูล'); // an ordinary outage keeps the old wording
  expect(formatIncidentMessage({ ...inc, detail: { offlineSince: OPENED } }, { name: 'x' }, 'opened', { baseUrl: 'https://x', now: OPENED })).toContain('เซนเซอร์หยุดส่งข้อมูล');
});
