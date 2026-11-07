import { test, expect } from 'vitest';
import { makePipelineApp } from './pipelineHelpers.js';

// Decision 2026-11-04 / t1-roles: staff sees every "จัดการ" page read-only; Users + Telegram are admin-only;
// viewer gets no raw data. The server is the real guard.

const ADMIN_READS = [
  '/api/sensors', '/api/gateways', '/api/rooms', '/api/rooms/1', '/api/rooms/1/ac-units',
  '/api/rules', '/api/system/status', '/api/audit',
  '/api/calibration/sessions', '/api/calibration/sessions/1',
];
const ADMIN_ONLY_READS = ['/api/users', '/api/notifier/settings'];

test('staff can GET every admin read page API (not 401/403)', async () => {
  const e = await makePipelineApp();
  // seed a calibration session so /api/calibration/sessions/1 exists and must answer 200 (a 404 would hide a missing route)
  expect((await e.as('admin')(e.request().post('/api/calibration/sessions').send({ sensorId: e.sensor.id }))).status).toBe(201);
  for (const url of ADMIN_READS) {
    const r = await e.as('staff')(e.request().get(url));
    expect([url, r.status]).toEqual([url, 200]);
  }
  expect((await e.as('staff')(e.request().get('/api/rules'))).status).toBe(200);
  expect((await e.as('staff')(e.request().get('/api/system/status'))).status).toBe(200);
  expect((await e.as('staff')(e.request().get('/api/audit'))).status).toBe(200);
  expect((await e.as('staff')(e.request().get('/api/calibration/sessions'))).status).toBe(200);
  const sid = e.sensor.id;
  const from = e.clock.now() - 3600_000;
  const cmp = await e.as('staff')(e.request().get(`/api/calibration/compare?sensorIds=${sid}&from=${from}&to=${e.clock.now()}`));
  expect(cmp.status).toBe(200);
});

test('staff gets 403 on Users and Telegram GET APIs; viewer too; anonymous 401', async () => {
  const e = await makePipelineApp();
  for (const url of ADMIN_ONLY_READS) {
    expect((await e.request().get(url)).status).toBe(401);
    expect((await e.as('staff')(e.request().get(url))).status).toBe(403);
    expect((await e.as('viewer')(e.request().get(url))).status).toBe(403);
    expect((await e.as('admin')(e.request().get(url))).status).toBe(200);
  }
});

test('viewer gets 403 on admin read APIs', async () => {
  const e = await makePipelineApp();
  for (const url of ['/api/rules', '/api/system/status', '/api/audit', '/api/calibration/sessions']) {
    expect([url, (await e.as('viewer')(e.request().get(url))).status]).toEqual([url, 403]);
  }
});

test('GET /api/sensors/:id/raw: viewer 403, staff 200, admin 200', async () => {
  const e = await makePipelineApp();
  const url = `/api/sensors/${e.sensor.id}/raw?hours=1`;
  expect((await e.request().get(url)).status).toBe(401);
  expect((await e.as('viewer')(e.request().get(url))).status).toBe(403);
  expect((await e.as('staff')(e.request().get(url))).status).toBe(200);
  expect((await e.as('admin')(e.request().get(url))).status).toBe(200);
});

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const WRITES = [
  ['post', '/api/sensors', { name: 'x', mac: 'aabbccddeeff' }],
  ['patch', '/api/sensors/1', { name: 'y' }],
  ['post', '/api/rooms', { name: 'ห้องใหม่' }],
  ['patch', '/api/rooms/1', { name: 'z' }],
  ['put', '/api/rooms/1/hours', { hours: [] }],
  ['post', '/api/rooms/1/ac-units', { code: 'A9', name: 'x', x_m: 1, y_m: 1 }],
  ['patch', '/api/ac-units/1', { name: 'x' }],
  ['delete', '/api/ac-units/1'],
  ['delete', '/api/rooms/1/plan2d'],
  ['delete', '/api/rooms/1/model3d'],
  ['patch', '/api/rules/ac_zone_hotter', { enabled: false }],
  ['post', '/api/calibration/sessions', { sensorId: 1 }],
  ['post', '/api/calibration/sessions/1/points', { referenceTemp: 25 }],
  ['post', '/api/calibration/sessions/1/apply', {}],
  ['post', '/api/calibration/sessions/1/discard', {}],
  ['post', '/api/users', { username: 'nnn', displayName: 'N', password: 'long-enough-pw', role: 'viewer' }],
  ['patch', '/api/users/1', { role: 'viewer' }],
  ['put', '/api/notifier/settings', { chatId: '-100123' }],
  ['post', '/api/notifier/test', {}],
];

test('staff and viewer get 403 on every write route (and anonymous 401)', async () => {
  const e = await makePipelineApp();
  for (const [m, u, b] of WRITES) {
    const anon = e.request()[m](u);
    expect([m, u, (await (b === undefined ? anon : anon.send(b))).status]).toEqual([m, u, 401]);
    for (const role of ['staff', 'viewer']) {
      const r = e.as(role)(e.request()[m](u));
      const res = await (b === undefined ? r : r.send(b));
      expect([role, m, u, res.status]).toEqual([role, m, u, 403]);
    }
  }
  for (const u of ['plan2d', 'model3d']) {
    const r = await e.as('staff')(e.request().post(`/api/rooms/1/${u}`)).attach('file', PNG, 'p.png');
    expect(r.status).toBe(403);
  }
});

test('staff keeps incident actions; staff and viewer may export reports', async () => {
  const e = await makePipelineApp();
  expect((await e.as('staff')(e.request().get('/api/incidents'))).status).toBe(200);
  const csv = await e.as('staff')(e.request().get(`/api/reports/readings.csv?roomId=1&from=${e.clock.now() - 3600_000}&to=${e.clock.now()}`));
  expect(csv.status).toBe(200);
  const viewerCsv = await e.as('viewer')(e.request().get(`/api/reports/readings.csv?roomId=1&from=${e.clock.now() - 3600_000}&to=${e.clock.now()}`));
  expect(viewerCsv.status).toBe(200);
});
