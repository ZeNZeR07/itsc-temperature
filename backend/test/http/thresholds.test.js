import { test, expect } from 'vitest';
import { makePipelineApp } from './pipelineHelpers.js';

const put = (e, role, body) => e.as(role)(e.request().put('/api/settings/thresholds')).send(body);
const pub = (e) => e.request().get('/api/settings/public');

test('PUT /api/settings/thresholds is admin only', async () => {
  const e = await makePipelineApp();
  expect((await e.request().put('/api/settings/thresholds').send({ temp_min: 19, temp_max: 25 })).status).toBe(401);
  expect((await put(e, 'staff', { temp_min: 19, temp_max: 25 })).status).toBe(403);
  expect((await put(e, 'viewer', { temp_min: 19, temp_max: 25 })).status).toBe(403);
  expect((await pub(e)).body).toEqual({ temp_min: 18, temp_max: 26 });
});

test('admin updates the range, public settings reflect it, and the change is audited with old and new values', async () => {
  const e = await makePipelineApp();
  const res = await put(e, 'admin', { temp_min: 19.5, temp_max: 27 });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ temp_min: 19.5, temp_max: 27 });
  expect((await pub(e)).body).toEqual({ temp_min: 19.5, temp_max: 27 });
  const a = e.services.audit.list({ limit: 5 }).find((x) => x.action === 'settings.thresholds');
  expect(a.detail).toEqual({ from: { temp_min: 18, temp_max: 26 }, to: { temp_min: 19.5, temp_max: 27 } });
});

test('the stored settings (read by the rules engine, readings and reports) change immediately', async () => {
  const e = await makePipelineApp();
  await put(e, 'admin', { temp_min: 20, temp_max: 22 });
  expect(e.services.settings.get('temp_min')).toBe(20);
  expect(e.services.settings.get('temp_max')).toBe(22);
});

test('invalid ranges are rejected with 400 and nothing changes', async () => {
  const e = await makePipelineApp();
  const bad = [
    { temp_min: 26, temp_max: 18 }, // min > max
    { temp_min: 22, temp_max: 22 }, // min == max
    { temp_min: 22, temp_max: 22.5 }, // gap < 1 °C
    { temp_min: -50, temp_max: 26 }, // out of sane bounds
    { temp_min: 18, temp_max: 80 },
    { temp_min: '18', temp_max: 26 }, // not a number
    { temp_min: 18 }, // missing
    { temp_min: 18, temp_max: 26, extra: 1 }, // unknown field
    {},
  ];
  for (const body of bad) {
    const res = await put(e, 'admin', body);
    expect(res.status, JSON.stringify(body)).toBe(400);
    expect(res.body.error).toBe('validation_error');
  }
  expect((await pub(e)).body).toEqual({ temp_min: 18, temp_max: 26 });
  expect(e.services.audit.list({ limit: 20 }).some((x) => x.action === 'settings.thresholds')).toBe(false);
});

test('boundary values are accepted', async () => {
  const e = await makePipelineApp();
  expect((await put(e, 'admin', { temp_min: 0, temp_max: 50 })).status).toBe(200);
  expect((await put(e, 'admin', { temp_min: 18, temp_max: 19 })).status).toBe(200);
});

test('saving the same range again returns 200 and writes no audit row', async () => {
  const e = await makePipelineApp();
  const res = await put(e, 'admin', { temp_min: 18, temp_max: 26 });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ temp_min: 18, temp_max: 26 });
  expect(e.services.audit.list({ limit: 20 }).some((x) => x.action === 'settings.thresholds')).toBe(false);
  // a real change afterwards is still audited exactly once
  await put(e, 'admin', { temp_min: 19, temp_max: 26 });
  await put(e, 'admin', { temp_min: 19, temp_max: 26 });
  expect(e.services.audit.list({ limit: 20 }).filter((x) => x.action === 'settings.thresholds')).toHaveLength(1);
});
