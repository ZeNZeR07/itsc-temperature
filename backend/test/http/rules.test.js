import { test, expect } from 'vitest';
import { makePipelineApp } from './pipelineHelpers.js';

async function setup() {
  const e = await makePipelineApp();
  const patch = (role, key, body) => e.as(role)(e.request().patch(`/api/rules/${key}`)).send(body);
  const stored = (key) => e.db.prepare('SELECT * FROM alert_rules WHERE rule_key = ?').get(key);
  return { ...e, patch, stored };
}

test('GET /api/rules is staff+admin (viewer 403) and lists the seeded rules with parsed params', async () => {
  const e = await setup();
  expect((await e.request().get('/api/rules')).status).toBe(401);
  expect((await e.as('staff')(e.request().get('/api/rules'))).status).toBe(200);
  expect((await e.as('viewer')(e.request().get('/api/rules'))).status).toBe(403);
  const res = await e.as('admin')(e.request().get('/api/rules'));
  expect(res.status).toBe(200);
  expect(res.body.rules).toHaveLength(7);
  const hot = res.body.rules.find((r) => r.rule_key === 'ac_zone_hotter');
  expect(hot).toMatchObject({ enabled: true, repeat_max: 0, repeat_interval_min: 30 });
  expect(hot.params.delta_c).toBe(1.5);
});

test('PATCH is admin only', async () => {
  const e = await setup();
  expect((await e.patch('staff', 'ac_zone_hotter', { enabled: false })).status).toBe(403);
  expect((await e.patch('viewer', 'ac_zone_hotter', { enabled: false })).status).toBe(403);
  expect(e.stored('ac_zone_hotter').enabled).toBe(1);
});

test('PATCH with delta_c: -1 → 400 and nothing changes', async () => {
  const e = await setup();
  const before = e.stored('ac_zone_hotter').params;
  const res = await e.patch('admin', 'ac_zone_hotter', { params: { delta_c: -1 } });
  expect(res.status).toBe(400);
  expect(res.body.error).toBe('validation_error');
  expect(e.stored('ac_zone_hotter').params).toBe(before);
});

test('params are checked against the schema of that specific rule', async () => {
  const e = await setup();
  // delta_c belongs to AC rules, not to sensor_offline
  expect((await e.patch('admin', 'sensor_offline', { params: { delta_c: 1 } })).status).toBe(400);
  expect((await e.patch('admin', 'sensor_offline', { params: { after_s: 0 } })).status).toBe(400);
  expect((await e.patch('admin', 'temp_out_of_range', { params: { consecutive_min: 1.5 } })).status).toBe(400);
  expect((await e.patch('admin', 'ac_zone_hotter', { params: { min_confidence: 1.2 } })).status).toBe(400);
  expect((await e.patch('admin', 'ac_slow_cooldown', { params: { min_confidence: -0.1 } })).status).toBe(400);
  expect((await e.patch('admin', 'low_battery', { params: { below_pct: 30, clear_pct: 25 } })).status).toBe(400);
});

test('valid params are merged into the stored params and audited', async () => {
  const e = await setup();
  const res = await e.patch('admin', 'ac_zone_hotter', { params: { delta_c: 2, min_confidence: 0.5 }, enabled: false, repeat_max: 3, repeat_interval_min: 15 });
  expect(res.status).toBe(200);
  expect(res.body.rule).toMatchObject({ rule_key: 'ac_zone_hotter', enabled: false, repeat_max: 3, repeat_interval_min: 15 });
  expect(res.body.rule.params).toMatchObject({ delta_c: 2, min_confidence: 0.5, duration_min: 30 });
  expect(JSON.parse(e.stored('ac_zone_hotter').params)).toMatchObject({ delta_c: 2, duration_min: 30 });
  expect(e.services.audit.list({ limit: 5 }).map((a) => a.action)).toContain('rules.update');
});

test('repeat_max (0–10) and repeat_interval_min (5–1440) bounds', async () => {
  const e = await setup();
  for (const body of [{ repeat_max: 11 }, { repeat_max: -1 }, { repeat_interval_min: 4 }, { repeat_interval_min: 1441 }, { repeat_max: 1.5 }]) {
    expect((await e.patch('admin', 'sensor_offline', body)).status).toBe(400);
  }
  expect((await e.patch('admin', 'sensor_offline', { repeat_max: 10, repeat_interval_min: 1440 })).status).toBe(200);
  expect((await e.patch('admin', 'sensor_offline', { repeat_max: 0, repeat_interval_min: 5 })).status).toBe(200);
});

test('unknown rule key → 404; empty body or unknown field → 400', async () => {
  const e = await setup();
  expect((await e.patch('admin', 'not_a_rule', { enabled: false })).status).toBe(404);
  expect((await e.patch('admin', 'sensor_offline', {})).status).toBe(400);
  expect((await e.patch('admin', 'sensor_offline', { rule_key: 'x' })).status).toBe(400);
});

test('t21: flap-protection params are editable within bounds, audited, and reject nonsense', async () => {
  const e = await setup();
  const ok = await e.patch('admin', 'gateway_offline', { params: { grace_s: 300, reopen_within_min: 20, notify_window_min: 15 } });
  expect(ok.status).toBe(200);
  expect(ok.body.rule.params).toEqual({ after_s: 180, grace_s: 300, reopen_within_min: 20, notify_window_min: 15 });
  const audit = e.services.audit.list({ limit: 5 }).find((a) => a.action === 'rules.update');
  expect(JSON.stringify(audit.detail)).toContain('grace_s');
  expect((await e.patch('admin', 'gateway_offline', { params: { grace_s: -1 } })).status).toBe(400);
  expect((await e.patch('admin', 'gateway_offline', { params: { grace_s: 99999 } })).status).toBe(400);
  expect((await e.patch('admin', 'gateway_offline', { params: { grace_s: 1.5 } })).status).toBe(400);
  expect((await e.patch('admin', 'sensor_offline', { params: { notify_window_min: 5000 } })).status).toBe(400);
  expect((await e.patch('admin', 'sensor_offline', { params: { grace_s: 10 } })).status).toBe(400); // sensors: after_s is their grace
  expect((await e.patch('admin', 'sensor_offline', { params: { reopen_within_min: 0, notify_window_min: 0 } })).status).toBe(200);
});

test('g4: never_grace_min (sensor_offline) is editable 0-1440, audited, rejects nonsense; gateway rule does not have it', async () => {
  const e = await setup();
  const ok = await e.patch('admin', 'sensor_offline', { params: { never_grace_min: 90 } });
  expect(ok.status).toBe(200);
  expect(ok.body.rule.params.never_grace_min).toBe(90);
  expect(JSON.stringify(e.services.audit.list({ limit: 5 }).find((a) => a.action === 'rules.update').detail)).toContain('never_grace_min');
  expect((await e.patch('admin', 'sensor_offline', { params: { never_grace_min: 0 } })).status).toBe(200);
  expect((await e.patch('admin', 'sensor_offline', { params: { never_grace_min: -1 } })).status).toBe(400);
  expect((await e.patch('admin', 'sensor_offline', { params: { never_grace_min: 1441 } })).status).toBe(400);
  expect((await e.patch('admin', 'sensor_offline', { params: { never_grace_min: 1.5 } })).status).toBe(400);
  expect((await e.patch('admin', 'gateway_offline', { params: { never_grace_min: 10 } })).status).toBe(400);
});

// ---- g7-telegram-wording part 2: a Telegram destination per rule ----
test('g7: every rule reports where its alerts go; defaults when nothing was chosen', async () => {
  const e = await setup();
  const res = await e.as('staff')(e.request().get('/api/rules'));
  const by = Object.fromEntries(res.body.rules.map((r) => [r.rule_key, r.notify_to]));
  expect(by).toEqual({
    temp_out_of_range: 'main', ac_zone_hotter: 'main', ac_baseline_dev: 'main', ac_slow_cooldown: 'main',
    gateway_offline: 'admin', sensor_offline: 'admin', low_battery: 'admin',
  });
  // it is a routing choice, not one of the tuning numbers: never listed among params
  for (const r of res.body.rules) expect(r.params.notify_to).toBeUndefined();
  expect(res.body.adminChatSet).toBe(false);
});

test('g7: the rules list says whether an admin group is set (a yes/no, never the id)', async () => {
  const e = await setup();
  e.services.settings.set('telegram_admin_chat_id', '-100777');
  const res = await e.as('staff')(e.request().get('/api/rules'));
  expect(res.body.adminChatSet).toBe(true);
  expect(JSON.stringify(res.body)).not.toContain('100777');
});

test('g7: PATCH notify_to stores the choice inside params, keeps the other params, validates it, and audits', async () => {
  const e = await setup();
  const before = JSON.parse(e.stored('gateway_offline').params);
  const r = await e.patch('admin', 'gateway_offline', { notify_to: 'both' });
  expect(r.status).toBe(200);
  expect(r.body.rule.notify_to).toBe('both');
  expect(JSON.parse(e.stored('gateway_offline').params)).toEqual({ ...before, notify_to: 'both' });
  for (const v of ['none', 'main', 'admin']) expect((await e.patch('admin', 'low_battery', { notify_to: v })).body.rule.notify_to).toBe(v);
  expect((await e.patch('admin', 'low_battery', { notify_to: 'everyone' })).status).toBe(400);
  expect((await e.patch('staff', 'low_battery', { notify_to: 'none' })).status).toBe(403);
  expect((await e.patch('viewer', 'low_battery', { notify_to: 'none' })).status).toBe(403);
  // editing the numbers afterwards keeps the choice; a partial params patch never drops it
  await e.patch('admin', 'gateway_offline', { params: { after_s: 200 } });
  expect(JSON.parse(e.stored('gateway_offline').params)).toMatchObject({ after_s: 200, notify_to: 'both' });
  // notify_to is not accepted inside params (strict schema)
  expect((await e.patch('admin', 'gateway_offline', { params: { notify_to: 'none' } })).status).toBe(400);
  const audits = e.services.audit.list({ limit: 30 }).filter((a) => a.action === 'rules.update');
  expect(audits.some((a) => a.detail.key === 'gateway_offline' && a.detail.notify_to === 'both')).toBe(true);
});

test('g7: a stored choice survives toggling the rule on / off', async () => {
  const e = await setup();
  await e.patch('admin', 'sensor_offline', { notify_to: 'none' });
  await e.patch('admin', 'sensor_offline', { enabled: false });
  expect(e.stored('sensor_offline').enabled).toBe(0);
  expect(JSON.parse(e.stored('sensor_offline').params).notify_to).toBe('none');
});
