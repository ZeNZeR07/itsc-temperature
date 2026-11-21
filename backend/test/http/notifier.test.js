import { test, expect } from 'vitest';
import { makePipelineApp } from './pipelineHelpers.js';

const get = (e, role) => e.as(role)(e.request().get('/api/notifier/settings'));
const put = (e, role, body) => e.as(role)(e.request().put('/api/notifier/settings')).send(body);
const test_ = (e, role) => e.as(role)(e.request().post('/api/notifier/test')).send({});

test('every notifier endpoint is admin only (401 / 403)', async () => {
  const e = await makePipelineApp();
  expect((await e.request().get('/api/notifier/settings')).status).toBe(401);
  for (const role of ['staff', 'viewer']) {
    expect((await get(e, role)).status).toBe(403);
    expect((await put(e, role, { chatId: '-100123' })).status).toBe(403);
    expect((await test_(e, role)).status).toBe(403);
  }
});

test('GET reports chat id, token presence (never the token) and queue backlog', async () => {
  const e = await makePipelineApp({ telegramBotToken: 'SECRET-TOKEN' });
  e.db.prepare("INSERT INTO incidents(type, target_kind, target_id, state, opened_at) VALUES ('t','sensor',1,'open',1)").run();
  e.db.prepare("INSERT INTO notification_queue(incident_id, text, created_at, attempts, next_attempt_at) VALUES (1,'x',1,0,1)").run();
  const res = await get(e, 'admin');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({
    chatId: null, adminChatId: null, tokenConfigured: true, pending: 1, publicBaseUrl: 'http://localhost:5173', linkBaseUrl: null,
    effectiveBaseUrl: 'http://localhost:5173', baseUrlIsLocal: true, summary: { enabled: false, time: '23:05', to: 'main', lastDay: null },
  });
  expect(JSON.stringify(res.body)).not.toContain('SECRET');
  expect((await get(await makePipelineApp(), 'admin')).body.tokenConfigured).toBe(false);
});

test('PUT stores a chat id, can clear it, rejects junk, and audits', async () => {
  const e = await makePipelineApp();
  const ok = await put(e, 'admin', { chatId: '-1001234567890' });
  expect(ok.status).toBe(200);
  expect(ok.body.chatId).toBe('-1001234567890');
  expect((await get(e, 'admin')).body.chatId).toBe('-1001234567890');
  expect((await put(e, 'admin', { chatId: '@itsc_alerts' })).status).toBe(200);
  expect((await put(e, 'admin', { chatId: 'not a chat' })).status).toBe(400);
  expect((await put(e, 'admin', {})).status).toBe(400);
  expect((await put(e, 'admin', { chatId: '' })).body.chatId).toBeNull();
  expect((await get(e, 'admin')).body.chatId).toBeNull();
  expect(e.services.audit.list({ limit: 10 }).map((a) => a.action)).toContain('notifier.settings_update');
});

test('POST /test answers notifier_not_running before the runtime attaches, then uses the sender', async () => {
  const e = await makePipelineApp();
  const before = await test_(e, 'admin');
  expect(before.status).toBe(200);
  expect(before.body).toEqual({ ok: false, error: 'notifier_not_running' });
  let calls = 0;
  e.services.attachNotifier({ sender: { sendTest: async () => { calls += 1; return { ok: true }; } } });
  const after = await test_(e, 'admin');
  expect(after.body).toEqual({ ok: true });
  expect(calls).toBe(1);
  expect(e.services.audit.list({ limit: 10 }).map((a) => a.action)).toContain('notifier.test');
});

// ---- g7-telegram-wording ----
const auditOf = (e, action) => e.services.audit.list({ limit: 30 }).filter((a) => a.action === action);

test('g7 part 2: the admin group has its own chat id (validated, clearable, audited, never mixed with the main one)', async () => {
  const e = await makePipelineApp();
  const ok = await put(e, 'admin', { adminChatId: '-1009998887776' });
  expect(ok.status).toBe(200);
  expect(ok.body).toMatchObject({ chatId: null, adminChatId: '-1009998887776' });
  expect((await put(e, 'admin', { chatId: '-100111' })).body).toMatchObject({ chatId: '-100111', adminChatId: '-1009998887776' });
  expect((await put(e, 'admin', { adminChatId: 'junk' })).status).toBe(400);
  expect((await put(e, 'admin', { adminChatId: '' })).body.adminChatId).toBeNull();
  const a = auditOf(e, 'notifier.settings_update');
  expect(a.length).toBeGreaterThanOrEqual(3);
  expect(JSON.stringify(a)).not.toContain('9998887776'); // the id itself is never written to the audit log
  expect(a.some((x) => JSON.stringify(x.detail).includes('adminChatIdSet'))).toBe(true);
});

test('g7 part 2: POST /test can target either group; an unknown target is refused', async () => {
  const e = await makePipelineApp();
  const targets = [];
  e.services.attachNotifier({ sender: { sendTest: async (t) => { targets.push(t); return { ok: true, link: 'http://x' }; } } });
  expect((await e.as('admin')(e.request().post('/api/notifier/test')).send({ target: 'admin' })).body).toEqual({ ok: true, link: 'http://x' });
  await test_(e, 'admin');
  expect(targets).toEqual(['admin', 'main']);
  expect((await e.as('admin')(e.request().post('/api/notifier/test')).send({ target: 'nope' })).status).toBe(400);
  expect(auditOf(e, 'notifier.test').map((a) => a.detail.target)).toContain('admin');
});

test('g7 part 4: the link address is a setting — validated (http/https, no path), saved as the origin, used at once, audited', async () => {
  const e = await makePipelineApp({ publicBaseUrl: 'http://localhost:5173' });
  const r = await put(e, 'admin', { linkBaseUrl: 'http://192.168.137.1:5173' });
  expect(r.status).toBe(200);
  expect(r.body).toMatchObject({ linkBaseUrl: 'http://192.168.137.1:5173', effectiveBaseUrl: 'http://192.168.137.1:5173', baseUrlIsLocal: false, publicBaseUrl: 'http://localhost:5173' });
  expect((await put(e, 'admin', { linkBaseUrl: 'https://itsc.example.ac.th/' })).body.linkBaseUrl).toBe('https://itsc.example.ac.th');
  for (const bad of ['ftp://x', 'javascript:alert(1)', 'http://x/path', 'http://x/?a=1', 'http://u:p@x', 'not a url', 'http://', 'http://a b']) {
    expect((await put(e, 'admin', { linkBaseUrl: bad })).status, bad).toBe(400);
  }
  // back to PUBLIC_BASE_URL; a link address that is localhost still gets the warning flag
  const cleared = await put(e, 'admin', { linkBaseUrl: '' });
  expect(cleared.body).toMatchObject({ linkBaseUrl: null, effectiveBaseUrl: 'http://localhost:5173', baseUrlIsLocal: true });
  expect((await put(e, 'admin', { linkBaseUrl: 'http://127.0.0.1:5173' })).body).toMatchObject({ baseUrlIsLocal: true });
  expect(auditOf(e, 'notifier.settings_update').some((x) => x.detail.linkBaseUrl === 'http://192.168.137.1:5173')).toBe(true);
});

test('g7 part 4: the origin check keeps using PUBLIC_BASE_URL — a chosen link address does not loosen it', async () => {
  const e = await makePipelineApp({ publicBaseUrl: 'http://localhost:5173' });
  await put(e, 'admin', { linkBaseUrl: 'http://evil.example:5173' });
  const res = await e.as('admin')(e.request().put('/api/notifier/settings')).set('Origin', 'http://evil.example:5173').send({ chatId: '-100123' });
  expect(res.status).toBe(403);
});

test('g7 part 3: the daily-summary settings are validated, default OFF, audited', async () => {
  const e = await makePipelineApp();
  expect((await get(e, 'admin')).body.summary).toEqual({ enabled: false, time: '23:05', to: 'main', lastDay: null });
  const r = await put(e, 'admin', { summaryEnabled: true, summaryTime: '22:30', summaryTo: 'both' });
  expect(r.body.summary).toEqual({ enabled: true, time: '22:30', to: 'both', lastDay: null });
  for (const bad of [{ summaryTime: '24:00' }, { summaryTime: '9:5' }, { summaryTime: '23:60' }, { summaryTo: 'nobody' }, { summaryEnabled: 'yes' }]) {
    expect((await put(e, 'admin', bad)).status, JSON.stringify(bad)).toBe(400);
  }
  expect(auditOf(e, 'notifier.settings_update').some((x) => x.detail.summaryEnabled === true && x.detail.summaryTo === 'both')).toBe(true);
});

test('g7 part 3: POST /summary-test is admin only and reports notifier_not_running before the runtime attaches', async () => {
  const e = await makePipelineApp();
  const post = (role) => e.as(role)(e.request().post('/api/notifier/summary-test')).send({});
  for (const role of ['staff', 'viewer']) expect((await post(role)).status).toBe(403);
  expect((await post('admin')).body).toEqual({ ok: false, error: 'notifier_not_running' });
  let n = 0;
  e.services.attachNotifier({ sender: {}, summary: { sendNow: async () => { n += 1; return { ok: true, sent: 1 }; } } });
  expect((await post('admin')).body).toEqual({ ok: true, sent: 1 });
  expect(n).toBe(1);
  expect(auditOf(e, 'notifier.summary_test')).toHaveLength(2);
});

test('g1 part 2: GET/PUT settings tell the admin which base URL the Telegram links use and whether a phone can open it', async () => {
  for (const [url, local] of [
    ['http://localhost:5173', true], ['http://127.0.0.1:5173', true], ['http://127.5.5.5', true], ['http://[::1]:5173', true],
    ['http://192.168.137.1:5173', false], ['http://100.64.1.2:5173', false], ['https://itsc.example.ac.th', false],
  ]) {
    const e = await makePipelineApp({ publicBaseUrl: url });
    const g = await get(e, 'admin');
    expect(g.body).toMatchObject({ publicBaseUrl: url, baseUrlIsLocal: local });
    expect((await put(e, 'admin', { chatId: '-100123' })).body).toMatchObject({ publicBaseUrl: url, baseUrlIsLocal: local });
  }
});

test('g1 part 2: the base URL fields are admin only — staff and viewer get 403, not the URL', async () => {
  const e = await makePipelineApp({ publicBaseUrl: 'http://192.168.137.1:5173' });
  for (const role of ['staff', 'viewer']) {
    const r = await get(e, role);
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).not.toContain('192.168');
  }
});
