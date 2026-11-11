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
