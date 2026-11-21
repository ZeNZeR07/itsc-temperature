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
  expect(res.body).toEqual({ chatId: null, tokenConfigured: true, pending: 1, publicBaseUrl: 'http://localhost:5173', baseUrlIsLocal: true });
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
