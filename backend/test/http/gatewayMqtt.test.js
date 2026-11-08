import { test, expect } from 'vitest';
import { makePipelineApp } from './pipelineHelpers.js';
import { verifyMqttPassword } from '../../src/modules/gatewayauth/password.js';

const call = (e, role, method, url, body) => {
  const r = e.as(role)(e.request()[method](url));
  return body === undefined ? r : r.send(body);
};
const gwId = (e, topic = 'gw') => e.db.prepare('SELECT id FROM gateways WHERE topic = ?').get(topic).id;

test('POST /gateways: admin adds a gateway before it is installed; audited; staff/viewer/anonymous refused', async () => {
  const e = await makePipelineApp();
  expect((await e.request().post('/api/gateways').send({ topic: 'esp32_a' })).status).toBe(401);
  expect((await call(e, 'staff', 'post', '/api/gateways', { topic: 'esp32_a' })).status).toBe(403);
  expect((await call(e, 'viewer', 'post', '/api/gateways', { topic: 'esp32_a' })).status).toBe(403);
  const res = await call(e, 'admin', 'post', '/api/gateways', { topic: 'esp32_a', name: 'ห้องแล็บ' });
  expect(res.status).toBe(201);
  expect(res.body.gateway).toMatchObject({ topic: 'esp32_a', name: 'ห้องแล็บ', online: 0, last_seen: null });
  expect(e.services.audit.list({ limit: 5, action: 'devices.gateway.create' })[0].detail).toMatchObject({ topic: 'esp32_a' });
});

test('POST /gateways validates: bad topic 400, duplicate 409, the backend MQTT user name is reserved', async () => {
  const e = await makePipelineApp({ mqttUsername: 'backend' });
  expect((await call(e, 'admin', 'post', '/api/gateways', { topic: 'bad topic!' })).status).toBe(400);
  expect((await call(e, 'admin', 'post', '/api/gateways', { topic: '' })).status).toBe(400);
  expect((await call(e, 'admin', 'post', '/api/gateways', { topic: 'x', extra: 1 })).status).toBe(400);
  expect((await call(e, 'admin', 'post', '/api/gateways', { topic: 'gw' })).status).toBe(409); // makePipelineApp already has 'gw'
  const res = await call(e, 'admin', 'post', '/api/gateways', { topic: 'backend' });
  expect(res.status).toBe(400);
  expect(res.body.error).toBe('reserved_name');
});

test('POST /gateways/:id/mqtt-password: shows the password once, stores only a hash, regenerating replaces it, audited without the secret', async () => {
  const e = await makePipelineApp();
  const id = gwId(e);
  const first = await call(e, 'admin', 'post', `/api/gateways/${id}/mqtt-password`, {});
  expect(first.status).toBe(200);
  expect(first.body).toMatchObject({ username: 'gw' });
  expect(first.body.password).toMatch(/^[A-Za-z0-9_-]{24,}$/);
  expect(first.headers['cache-control']).toMatch(/no-store/);
  const stored = e.db.prepare('SELECT password_hash FROM gateway_credentials WHERE gateway_id = ?').get(id).password_hash;
  expect(stored).not.toContain(first.body.password);
  expect(verifyMqttPassword(first.body.password, stored)).toBe(true);

  const second = await call(e, 'admin', 'post', `/api/gateways/${id}/mqtt-password`, {});
  expect(second.body.password).not.toBe(first.body.password);
  const stored2 = e.db.prepare('SELECT password_hash FROM gateway_credentials WHERE gateway_id = ?').get(id).password_hash;
  expect(verifyMqttPassword(first.body.password, stored2)).toBe(false);
  expect(verifyMqttPassword(second.body.password, stored2)).toBe(true);

  const entries = e.services.audit.list({ limit: 5, action: 'devices.gateway.mqtt_password' });
  expect(entries).toHaveLength(2);
  expect(entries.map((a) => a.detail.regenerated).sort()).toEqual([false, true]);
  const dump = JSON.stringify(e.services.audit.list({ limit: 50 }));
  expect(dump).not.toContain(first.body.password);
  expect(dump).not.toContain(second.body.password);
  expect(dump).not.toContain('$7$');
});

test('POST /gateways/:id/mqtt-password refuses a gateway whose name is the backend MQTT user (reserved_name)', async () => {
  const e = await makePipelineApp({ mqttUsername: 'backend' });
  const reserved = e.services.devices.touchGateway('backend'); // possible through the old open broker
  const res = await call(e, 'admin', 'post', `/api/gateways/${reserved.id}/mqtt-password`, {});
  expect(res.status).toBe(400);
  expect(res.body.error).toBe('reserved_name');
  expect(e.db.prepare('SELECT COUNT(*) AS n FROM gateway_credentials WHERE gateway_id = ?').get(reserved.id).n).toBe(0);
});

test('mqtt-password is admin only, 404 for an unknown gateway, 400 for a body', async () => {
  const e = await makePipelineApp();
  const id = gwId(e);
  expect((await e.request().post(`/api/gateways/${id}/mqtt-password`).send({})).status).toBe(401);
  expect((await call(e, 'staff', 'post', `/api/gateways/${id}/mqtt-password`, {})).status).toBe(403);
  expect((await call(e, 'viewer', 'post', `/api/gateways/${id}/mqtt-password`, {})).status).toBe(403);
  expect((await call(e, 'admin', 'post', '/api/gateways/999/mqtt-password', {})).status).toBe(404);
  expect((await call(e, 'admin', 'post', `/api/gateways/${id}/mqtt-password`, { password: 'mine' })).status).toBe(400);
});

test('no API ever returns a hash: gateway list and system status only say whether a password is set', async () => {
  const e = await makePipelineApp();
  const id = gwId(e);
  const before = await call(e, 'admin', 'get', '/api/gateways');
  expect(before.body.gateways[0].mqtt).toEqual({ hasPassword: false, setAt: null });
  const pw = (await call(e, 'admin', 'post', `/api/gateways/${id}/mqtt-password`, {})).body.password;
  for (const role of ['admin', 'staff']) {
    const list = await call(e, role, 'get', '/api/gateways');
    const status = await call(e, role, 'get', '/api/system/status');
    expect(list.body.gateways[0].mqtt).toMatchObject({ hasPassword: true });
    expect(status.body.gateways[0].mqtt).toMatchObject({ hasPassword: true });
    for (const body of [list.text, status.text]) {
      expect(body).not.toContain('$7$');
      expect(body).not.toContain(pw);
    }
  }
});

test('GET /sensors/:id/gateways lists which gateways hear a sensor (RSSI, the one in use); 404 for an unknown sensor', async () => {
  const e = await makePipelineApp();
  const gw2 = e.services.devices.touchGateway('gw2');
  const gw1 = e.services.devices.getGateway(gwId(e));
  e.services.devices.noteHeard({ sensorId: e.sensor.id, gatewayId: gw1.id, rssi: -82, ts: e.clock.now() });
  e.services.devices.noteHeard({ sensorId: e.sensor.id, gatewayId: gw2.id, rssi: -61, ts: e.clock.now() });
  const res = await call(e, 'viewer', 'get', `/api/sensors/${e.sensor.id}/gateways`);
  expect(res.status).toBe(200);
  expect(res.body.gateways).toHaveLength(2);
  expect(res.body.gateways.find((g) => g.topic === 'gw2')).toMatchObject({ rssi: -61, used: true });
  expect(res.body.gateways.find((g) => g.topic === 'gw')).toMatchObject({ rssi: -82, used: false });
  expect((await call(e, 'admin', 'get', '/api/sensors/999/gateways')).status).toBe(404);
  expect((await e.request().get(`/api/sensors/${e.sensor.id}/gateways`)).status).toBe(401);
});
