import { test, expect } from 'vitest';
import { makePipelineApp } from './pipelineHelpers.js';
import { addRaw, addMinute } from './helpers.js';

const status = (e, role) => e.as(role)(e.request().get('/api/system/status'));
const audit = (e, role, q = '') => e.as(role)(e.request().get(`/api/audit${q}`));

test('system endpoints: staff+admin read, viewer 403, anonymous 401', async () => {
  const e = await makePipelineApp();
  expect((await e.request().get('/api/system/status')).status).toBe(401);
  expect((await e.request().get('/api/audit')).status).toBe(401);
  expect((await status(e, 'viewer')).status).toBe(403);
  expect((await audit(e, 'viewer')).status).toBe(403);
  expect((await status(e, 'staff')).status).toBe(200);
  expect((await audit(e, 'staff')).status).toBe(200);
});

test('admin gets every status key, with runtime services attached', async () => {
  const e = await makePipelineApp({ telegramBotToken: 'T' });
  const now = e.clock.now();
  addRaw(e.db, e.sensor.id, now - 1000, 24);
  addRaw(e.db, e.sensor.id, now - 25 * 3600_000, 24); // older than 24h: not counted
  addMinute(e.db, e.sensor.id, now - 60_000, 24);
  e.services.settings.set('telegram_chat_id', '-100123');
  e.services.attachRuntime({
    ingest: { status: () => ({ connected: true, lastMessageAt: 5, received: 7, rejected: 1, invalid: 2 }) },
    rawWriter: { pending: () => 3 },
    notifier: { queue: { pendingCount: () => 4 }, sender: { status: () => ({ lastSentAt: 50, lastError: { at: 60, reason: 'http_502' } }) } },
    backup: { last: () => ({ file: '/x/y/b.sqlite', at: 99, count: 3, error: null, running: false }) },
    snapshots: { count: () => 12 },
  });
  const res = await status(e, 'admin');
  expect(res.status).toBe(200);
  expect(res.body.mqtt).toEqual({ connected: true, lastMessageAt: 5, received: 7, rejected: 1, invalid: 2 });
  expect(res.body.gateways).toHaveLength(1);
  expect(res.body.gateways[0]).toMatchObject({ topic: 'gw' });
  expect(res.body.db.rawRows).toBe(1);
  expect(res.body.db.m1Rows).toBe(1);
  expect(res.body.db.sizeBytes).toBeGreaterThan(0);
  expect(res.body.storage).toEqual({ pendingWrites: 3 });
  expect(res.body.notifier).toEqual({
    pending: 4, tokenConfigured: true, chatConfigured: true, lastSentAt: 50, lastError: { at: 60, reason: 'http_502' },
  });
  expect(res.body.backup).toMatchObject({ lastFile: 'b.sqlite', lastAt: 99, count: 3, error: null, running: false });
  expect(typeof res.body.startedAt).toBe('number');
  expect(res.body.snapshots).toEqual({ count: 12 });
  expect(typeof res.body.uptimeS).toBe('number');
  expect(typeof res.body.version).toBe('string');
  expect(JSON.stringify(res.body)).not.toContain('"T"');
});

test('a gateway whose last message is older than the gateway_offline rule is reported offline even if the DB flag says online', async () => {
  const e = await makePipelineApp();
  const now = e.clock.now();
  e.services.attachRuntime({ ingest: { status: () => ({ connected: true }) } });
  e.db.prepare('UPDATE gateways SET online = 1, last_seen = ?').run(now - 60_000);
  expect((await status(e, 'admin')).body.gateways[0].online).toBe(true);
  e.db.prepare('UPDATE gateways SET online = 1, last_seen = ?').run(now - 34 * 60_000);
  expect((await status(e, 'admin')).body.gateways[0]).toMatchObject({ online: false, stale: true });
});

test('status degrades safely before the runtime is attached', async () => {
  const e = await makePipelineApp();
  const res = await status(e, 'admin');
  expect(res.status).toBe(200);
  expect(res.body.mqtt.connected).toBe(false);
  expect(res.body.storage.pendingWrites).toBe(0);
  expect(res.body.notifier).toMatchObject({ tokenConfigured: false, chatConfigured: false });
  expect(res.body.backup).toMatchObject({ lastFile: null, lastAt: null, count: 0, error: null, running: false, level: 'warning' });
  expect(res.body.notifier).toMatchObject({ lastSentAt: null, lastError: null });
  expect(res.body.snapshots.count).toBe(0);
});

test('GET /api/audit returns { entries } newest first and paginates with before', async () => {
  const e = await makePipelineApp();
  for (let i = 0; i < 5; i++) e.services.audit.write({ userId: 1, action: `act.${i}`, detail: { i } });
  const all = (await audit(e, 'admin')).body.entries;
  expect(all.length).toBeGreaterThanOrEqual(5);
  expect(all[0].id).toBeGreaterThan(all[1].id);
  const page = await audit(e, 'admin', `?limit=2&before=${all[1].id}`);
  expect(page.body.entries).toHaveLength(2);
  expect(page.body.entries[0].id).toBe(all[2].id);
  expect(typeof page.body.entries[0].action).toBe('string');
  expect((await audit(e, 'admin', '?limit=0')).status).toBe(400);
});

test('GET /api/audit includes username/display_name of the acting user (staff cannot list /api/users)', async () => {
  const e = await makePipelineApp();
  const uid = (await e.as('admin')(e.request().get('/api/users'))).body.users[0].id;
  e.services.audit.write({ userId: uid, action: 'act.named' });
  e.services.audit.write({ userId: null, action: 'act.system' });
  const entries = (await audit(e, 'staff')).body.entries;
  const named = entries.find((x) => x.action === 'act.named');
  expect(typeof named.username).toBe('string');
  expect(typeof named.display_name).toBe('string');
  const sys = entries.find((x) => x.action === 'act.system');
  expect(sys.username).toBeNull();
  expect(sys.display_name).toBeNull();
  expect((await audit(e, 'admin', '?before=abc')).status).toBe(400);
});

async function seedAudit(e) {
  const users = (await e.as('admin')(e.request().get('/api/users'))).body.users;
  const adminId = users.find((u) => u.username === 'admin').id;
  const staffId = users.find((u) => u.username === 'staff').id;
  const at = (iso) => Date.parse(iso);
  const ins = e.db.prepare('INSERT INTO audit_log(at, user_id, ip, action, detail) VALUES (?, ?, NULL, ?, NULL)');
  e.db.prepare('DELETE FROM audit_log').run();
  ins.run(at('2026-11-01T10:00:00+07:00'), adminId, 'rules.update');
  ins.run(at('2026-11-02T10:00:00+07:00'), staffId, 'auth.login_success');
  ins.run(at('2026-11-03T10:00:00+07:00'), adminId, 'rules.update');
  ins.run(at('2026-11-04T10:00:00+07:00'), null, 'cli.create_admin');
  return { adminId, staffId, at };
}

test('GET /api/audit filters by action (server side)', async () => {
  const e = await makePipelineApp();
  await seedAudit(e);
  const res = await audit(e, 'staff', '?action=rules.update');
  expect(res.status).toBe(200);
  expect(res.body.entries.map((x) => x.action)).toEqual(['rules.update', 'rules.update']);
  expect((await audit(e, 'staff', '?action=nope')).body.entries).toEqual([]);
});

test('GET /api/audit filters by user_id', async () => {
  const e = await makePipelineApp();
  const { staffId } = await seedAudit(e);
  const res = await audit(e, 'admin', `?user_id=${staffId}`);
  expect(res.body.entries.map((x) => x.action)).toEqual(['auth.login_success']);
});

test('GET /api/audit filters by date range (from/to epoch ms, inclusive)', async () => {
  const e = await makePipelineApp();
  const { at } = await seedAudit(e);
  const from = at('2026-11-02T00:00:00+07:00');
  const to = at('2026-11-03T23:59:59.999+07:00');
  const res = await audit(e, 'admin', `?from=${from}&to=${to}`);
  expect(res.body.entries.map((x) => x.at)).toEqual([at('2026-11-03T10:00:00+07:00'), at('2026-11-02T10:00:00+07:00')]);
  expect((await audit(e, 'admin', `?from=${at('2026-11-04T00:00:00+07:00')}`)).body.entries).toHaveLength(1);
  expect((await audit(e, 'admin', `?to=${at('2026-11-01T23:59:59+07:00')}`)).body.entries).toHaveLength(1);
});

test('GET /api/audit combines filters with before-pagination', async () => {
  const e = await makePipelineApp();
  await seedAudit(e);
  const first = (await audit(e, 'admin', '?action=rules.update&limit=1')).body.entries;
  expect(first).toHaveLength(1);
  const next = (await audit(e, 'admin', `?action=rules.update&limit=1&before=${first[0].id}`)).body.entries;
  expect(next).toHaveLength(1);
  expect(next[0].id).toBeLessThan(first[0].id);
  expect((await audit(e, 'admin', `?action=rules.update&before=${next[0].id}`)).body.entries).toEqual([]);
});

test('GET /api/audit rejects bad filters with 400', async () => {
  const e = await makePipelineApp();
  for (const q of ['?from=abc', '?to=1.5', '?user_id=x', '?user_id=0', '?from=200&to=100', `?action=${'a'.repeat(100)}`, '?action=', '?unknown=1']) {
    expect((await audit(e, 'admin', q)).status, q).toBe(400);
  }
});

test('GET /api/audit/filters lists known actions and users for the filter dropdowns (staff+admin)', async () => {
  const e = await makePipelineApp();
  await seedAudit(e);
  expect((await e.request().get('/api/audit/filters')).status).toBe(401);
  expect((await e.as('viewer')(e.request().get('/api/audit/filters'))).status).toBe(403);
  const res = await e.as('staff')(e.request().get('/api/audit/filters'));
  expect(res.status).toBe(200);
  expect(res.body.actions).toEqual(['auth.login_success', 'cli.create_admin', 'rules.update']);
  expect(res.body.users.map((u) => u.username).sort()).toEqual(['admin', 'staff']);
  expect(res.body.users[0]).toHaveProperty('id');
  expect(res.body.users[0]).toHaveProperty('display_name');
});

// ---- t17-system-status ----
const H = 3600_000;
const backupLevel = async (e, lastAt, error = null) => {
  e.services.attachRuntime({ backup: { last: () => ({ file: lastAt == null ? null : 'x/b.sqlite', at: lastAt, count: lastAt == null ? 0 : 1, error, running: false }) } });
  return (await status(e, 'admin')).body.backup.level;
};

test('backup level: ok < 26 h, warning 26–48 h, error > 48 h, error when the last run failed, warning when there is no backup yet', async () => {
  const e = await makePipelineApp();
  const now = e.clock.now();
  expect(await backupLevel(e, now - 3 * H)).toBe('ok');
  expect(await backupLevel(e, now - 25.9 * H)).toBe('ok');
  expect(await backupLevel(e, now - 27 * H)).toBe('warning');
  expect(await backupLevel(e, now - 47 * H)).toBe('warning');
  expect(await backupLevel(e, now - 49 * H)).toBe('error');
  expect(await backupLevel(e, now - H, { at: now - 60_000, message: 'disk full' })).toBe('error');
  expect(await backupLevel(e, null)).toBe('warning');
  expect((await status(e, 'admin')).body.backup.error).toBeNull();
});

test('backup status never exposes the server folder path (file name only)', async () => {
  const e = await makePipelineApp();
  e.services.attachRuntime({ backup: { last: () => ({ file: String.raw`C:\srv\data\backups\itsc-20261103-023000.sqlite`, at: e.clock.now(), count: 1, error: null, running: false }) } });
  const body = (await status(e, 'admin')).body;
  expect(body.backup.lastFile).toBe('itsc-20261103-023000.sqlite');
  expect(JSON.stringify(body)).not.toContain('srv');
});

test('gateways report how many sensors each one heard in the last 24 hours (deleted sensors excluded)', async () => {
  const e = await makePipelineApp();
  const now = e.clock.now();
  const gw = e.services.devices.touchGateway('gw');
  const s2 = e.services.devices.ensureSensor({ mac: 'a4c1384167e2', gatewayId: gw.id, label: 'S2' });
  const s3 = e.services.devices.ensureSensor({ mac: 'a4c1384167e3', gatewayId: gw.id, label: 'S3' });
  const ins = e.db.prepare('INSERT OR REPLACE INTO sensor_gateways(sensor_id, gateway_id, rssi, last_seen) VALUES (?, ?, -60, ?)');
  ins.run(e.sensor.id, gw.id, now - 1000);
  ins.run(s2.id, gw.id, now - 25 * H); // too old
  ins.run(s3.id, gw.id, now - 1000);
  e.db.prepare('UPDATE sensors SET deleted_at = ? WHERE id = ?').run(now, s3.id);
  expect((await status(e, 'admin')).body.gateways[0].sensorsHeard).toBe(1);
});

test('POST /api/system/backup: admin only, runs a backup, writes an audit entry; staff 403, viewer 403, anonymous 401', async () => {
  const e = await makePipelineApp();
  let runs = 0;
  e.services.attachRuntime({ backup: {
    runNow: async () => { runs += 1; return 'x/itsc-1.sqlite'; },
    last: () => ({ file: 'x/itsc-1.sqlite', at: e.clock.now(), count: 1, error: null, running: false }),
  } });
  const post = (role) => (role ? e.as(role)(e.request().post('/api/system/backup').send({})) : e.request().post('/api/system/backup').send({}));
  expect((await post()).status).toBe(401);
  expect((await post('viewer')).status).toBe(403);
  expect((await post('staff')).status).toBe(403);
  expect(runs).toBe(0);
  const res = await post('admin');
  expect(res.status).toBe(200);
  expect(runs).toBe(1);
  expect(res.body.backup).toMatchObject({ lastFile: 'itsc-1.sqlite', level: 'ok' });
  const entries = (await audit(e, 'admin', '?action=system.backup')).body.entries;
  expect(entries).toHaveLength(1);
});

test('POST /api/system/backup: 409 while one is running, 500-class error is reported, 503 before the runtime is attached', async () => {
  const e = await makePipelineApp();
  const post = () => e.as('admin')(e.request().post('/api/system/backup').send({}));
  expect((await post()).status).toBe(503);
  e.services.attachRuntime({ backup: { runNow: async () => { throw new Error('backup_running'); }, last: () => ({ file: null, at: null, count: 0, error: null, running: true }) } });
  const busy = await post();
  expect(busy.status).toBe(409);
  expect(busy.body.error).toBe('backup_running');
  e.services.attachRuntime({ backup: { runNow: async () => { throw new Error('disk full'); }, last: () => ({ file: null, at: null, count: 0, error: { at: 1, message: 'disk full' }, running: false }) } });
  const failed = await post();
  expect(failed.status).toBe(500);
  expect(failed.body.error).toBe('backup_failed');
  expect((await audit(e, 'admin', '?action=system.backup_failed')).body.entries).toHaveLength(1);
});
