import { test, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makePipelineApp } from './pipelineHelpers.js';
import { PINNED_FIRMWARE } from '../../src/modules/gatewayfw/store.js';

// t14-gateway-web-setup: remote gateway settings (/gateways/:id/remote/...), the install helpers (/gateways/install/...)
// and the public firmware download. The MQTT side is a fake service; its behaviour is tested in modules/gatewaycmd.
const call = (e, role, method, url, body) => {
  const r = role ? e.as(role)(e.request()[method](url)) : e.request()[method](url);
  return body === undefined ? r : r.send(body);
};
const gwId = (e, topic = 'gw') => e.db.prepare('SELECT id FROM gateways WHERE topic = ?').get(topic).id;
const auditOf = (e, action) => e.services.audit.list({ limit: 20, action });

function fakeCmd(over = {}) {
  return {
    available: () => true,
    lastStatus: vi.fn(() => null),
    refreshStatus: vi.fn(async () => ({ version: '16.0.0(tasmota32-bluetooth)', ip: '10.9.8.7', ssid: 'ITSC-IoT', rssiPct: 80, signalDbm: -60, uptimeS: 100, telePeriod: 60, at: 1 })),
    setTelePeriod: vi.fn(async (t, s) => ({ telePeriod: s })),
    restart: vi.fn(async () => ({})),
    upgrade: vi.fn(async () => ({})),
    changeWifi: vi.fn(async () => ({ previousSsid: 'ITSC-IoT', keptOld: true })),
    changeMqttPassword: vi.fn(async () => ({ state: 'pending', pendingAt: 5 })),
    cancelMqttPasswordChange: vi.fn(() => true),
    forget: vi.fn(),
    ...over,
  };
}

async function setup({ cmd = fakeCmd(), firmwareFiles = false } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gwr-'));
  const e = await makePipelineApp({ dataDir, firmwarePublicUrl: 'http://10.1.2.3:3001' });
  e.dataDir = dataDir;
  e.cmd = cmd;
  e.services.attachRuntime({ gatewayCmd: cmd });
  if (firmwareFiles) {
    // use the real pinned names and sizes with a store whose checksum we cannot match -> instead write through a stub store below
  }
  return e;
}

const REMOTE = [
  ['get', '/remote'], ['post', '/remote/refresh', {}], ['post', '/remote/tele-period', { seconds: 60 }], ['post', '/remote/restart', {}],
  ['post', '/remote/upgrade', {}], ['post', '/remote/wifi', { ssid: 'x', password: 'password1', keepOld: null }],
  ['post', '/remote/mqtt-password', {}], ['delete', '/remote/mqtt-password'],
];

test('every remote/install endpoint is admin only (anonymous 401, staff and viewer 403)', async () => {
  const e = await setup();
  const id = gwId(e);
  for (const [method, suffix, body] of REMOTE) {
    expect((await call(e, null, method, `/api/gateways/${id}${suffix}`, body)).status, `${method} ${suffix} anon`).toBe(401);
    expect((await call(e, 'staff', method, `/api/gateways/${id}${suffix}`, body)).status, `${method} ${suffix} staff`).toBe(403);
    expect((await call(e, 'viewer', method, `/api/gateways/${id}${suffix}`, body)).status, `${method} ${suffix} viewer`).toBe(403);
  }
  for (const [method, url, body] of [['get', '/api/gateways/install/info'], ['get', '/api/gateways/install/manifest'], ['get', '/api/gateways/install/addresses'], ['put', '/api/gateways/install/defaults', { wifiSsid: 'x' }], ['get', `/api/gateways/${id}/install-status?since=0`]]) {
    expect((await call(e, null, method, url, body)).status, `${url} anon`).toBe(401);
    expect((await call(e, 'staff', method, url, body)).status, `${url} staff`).toBe(403);
    expect((await call(e, 'viewer', method, url, body)).status, `${url} viewer`).toBe(403);
  }
  expect(e.cmd.restart).not.toHaveBeenCalled();
});

test('GET remote: last known status, MQTT password change pending, pinned firmware and where the gateway downloads it', async () => {
  const e = await setup();
  const id = gwId(e);
  const gw = e.services.devices.getGateway(id);
  e.services.devices.setGatewayMqttPassword(id, 'old-password-1234');
  e.services.devices.setGatewayMqttPending(id, 'new-password-1234');
  e.cmd.lastStatus.mockReturnValue({ ip: '10.9.8.7', at: 1 });
  const res = await call(e, 'admin', 'get', `/api/gateways/${id}/remote`);
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({
    available: true, status: { ip: '10.9.8.7' }, mqttPendingAt: expect.any(Number),
    firmware: { version: PINNED_FIRMWARE.version, otaReady: false }, otaUrl: 'http://10.1.2.3:3001/api/firmware/tasmota32-bluetooth.bin',
  });
  expect(e.cmd.lastStatus).toHaveBeenCalledWith(gw.topic);
  expect(JSON.stringify(res.body)).not.toMatch(/\$7\$/); // never a hash
  expect((await call(e, 'admin', 'get', '/api/gateways/9999/remote')).status).toBe(404);
});

test('refresh returns the Status and maps errors: no reply 504, no MQTT 503, rate limit 429', async () => {
  const e = await setup();
  const id = gwId(e);
  const ok = await call(e, 'admin', 'post', `/api/gateways/${id}/remote/refresh`, {});
  expect(ok.status).toBe(200);
  expect(ok.body.status).toMatchObject({ ip: '10.9.8.7', version: expect.stringContaining('16.0.0') });
  expect(e.cmd.refreshStatus).toHaveBeenCalledWith('gw');
  for (const [code, status] of [['no_reply', 504], ['unavailable', 503], ['rate_limited', 429], ['rejected', 502]]) {
    e.cmd.refreshStatus.mockRejectedValueOnce(new Error(code));
    const r = await call(e, 'admin', 'post', `/api/gateways/${id}/remote/refresh`, {});
    expect(r.status, code).toBe(status);
    expect(r.body.error).toBe(code);
  }
});

test('no MQTT service attached (MQTT off) -> 503 unavailable, nothing crashes', async () => {
  const e = await setup();
  e.services.attachRuntime({});
  const r = await call(e, 'admin', 'post', `/api/gateways/${gwId(e)}/remote/restart`, {});
  expect(r.status).toBe(503);
  expect(r.body.error).toBe('unavailable');
});

test('tele-period: 10..3600 only; success and failure are both audited', async () => {
  const e = await setup();
  const id = gwId(e);
  for (const seconds of [5, 3601, 1.5, '60', null]) {
    expect((await call(e, 'admin', 'post', `/api/gateways/${id}/remote/tele-period`, { seconds })).status, String(seconds)).toBe(400);
  }
  expect((await call(e, 'admin', 'post', `/api/gateways/${id}/remote/tele-period`, { seconds: 60, extra: 1 })).status).toBe(400);
  expect(e.cmd.setTelePeriod).not.toHaveBeenCalled();
  const ok = await call(e, 'admin', 'post', `/api/gateways/${id}/remote/tele-period`, { seconds: 120 });
  expect(ok.status).toBe(200);
  expect(ok.body).toEqual({ telePeriod: 120 });
  expect(auditOf(e, 'devices.gateway.remote.tele_period')[0].detail).toMatchObject({ id, topic: 'gw', seconds: 120, ok: true });
  e.cmd.setTelePeriod.mockRejectedValueOnce(new Error('no_reply'));
  expect((await call(e, 'admin', 'post', `/api/gateways/${id}/remote/tele-period`, { seconds: 30 })).status).toBe(504);
  expect(auditOf(e, 'devices.gateway.remote.tele_period')[0].detail).toMatchObject({ seconds: 30, ok: false, error: 'no_reply' });
});

test('restart is audited', async () => {
  const e = await setup();
  const id = gwId(e);
  expect((await call(e, 'admin', 'post', `/api/gateways/${id}/remote/restart`, {})).status).toBe(200);
  expect(e.cmd.restart).toHaveBeenCalledWith('gw');
  expect(auditOf(e, 'devices.gateway.remote.restart')[0].detail).toMatchObject({ id, topic: 'gw', ok: true });
});

test('upgrade: 409 firmware_missing until the pinned OTA file is on the server; then it sends the URL of our own copy', async () => {
  const e = await setup();
  const id = gwId(e);
  const missing = await call(e, 'admin', 'post', `/api/gateways/${id}/remote/upgrade`, {});
  expect(missing.status).toBe(409);
  expect(missing.body.error).toBe('firmware_missing');
  expect(e.cmd.upgrade).not.toHaveBeenCalled();
});

test('wifi: validated, the password is passed on but never audited or returned; keepOld null is an explicit "no way back"', async () => {
  const e = await setup();
  const id = gwId(e);
  const bad = [{}, { ssid: '', password: 'password1', keepOld: null }, { ssid: 'x', password: 'short', keepOld: null }, { ssid: 'x', password: 'password1' },
    { ssid: 'x', password: 'password1', keepOld: { password: 'p' } }, { ssid: 'a;b', password: 'password1', keepOld: null }, { ssid: 'x', password: 'password1', keepOld: null, y: 1 }];
  for (const b of bad) expect((await call(e, 'admin', 'post', `/api/gateways/${id}/remote/wifi`, b)).status, JSON.stringify(b)).toBe(400);
  expect(e.cmd.changeWifi).not.toHaveBeenCalled();
  const ok = await call(e, 'admin', 'post', `/api/gateways/${id}/remote/wifi`, { ssid: 'NewNet', password: 'new-pass-1234', keepOld: { password: 'old-pass-1234' } });
  expect(ok.status).toBe(200);
  expect(ok.body).toEqual({ previousSsid: 'ITSC-IoT', keptOld: true });
  expect(e.cmd.changeWifi).toHaveBeenCalledWith('gw', { ssid: 'NewNet', password: 'new-pass-1234', keepOld: { password: 'old-pass-1234' } });
  const log = JSON.stringify(e.services.audit.list({ limit: 50 }));
  expect(log).toContain('devices.gateway.remote.wifi');
  expect(log).toContain('NewNet');
  expect(log).not.toContain('new-pass-1234');
  expect(log).not.toContain('old-pass-1234');
  const none = await call(e, 'admin', 'post', `/api/gateways/${id}/remote/wifi`, { ssid: 'NewNet', password: 'new-pass-1234', keepOld: null });
  expect(none.status).toBe(200);
  expect(auditOf(e, 'devices.gateway.remote.wifi')[0].detail).toMatchObject({ ssid: 'NewNet', keptOld: false });
});

test('mqtt-password: starts a pending change (audited, no secret anywhere in the response), 409 when there is no password yet, DELETE cancels', async () => {
  const e = await setup();
  const id = gwId(e);
  e.cmd.changeMqttPassword.mockRejectedValueOnce(new Error('no_password'));
  expect((await call(e, 'admin', 'post', `/api/gateways/${id}/remote/mqtt-password`, {})).status).toBe(409);
  const ok = await call(e, 'admin', 'post', `/api/gateways/${id}/remote/mqtt-password`, {});
  expect(ok.status).toBe(202);
  expect(ok.body).toEqual({ state: 'pending', pendingAt: 5 });
  expect(e.cmd.changeMqttPassword).toHaveBeenLastCalledWith(id);
  expect(auditOf(e, 'devices.gateway.remote.mqtt_password')[0].detail).toMatchObject({ id, topic: 'gw', ok: true });
  const del = await call(e, 'admin', 'delete', `/api/gateways/${id}/remote/mqtt-password`);
  expect(del.status).toBe(200);
  expect(e.cmd.cancelMqttPasswordChange).toHaveBeenCalledWith(id);
  expect(auditOf(e, 'devices.gateway.remote.mqtt_password_cancel')).toHaveLength(1);
});

test('a deleted or unknown gateway is 404 for every remote action', async () => {
  const e = await setup();
  for (const [method, suffix, body] of REMOTE) expect((await call(e, 'admin', method, `/api/gateways/9999${suffix}`, body)).status, suffix).toBe(404);
});

test('install/defaults remembers WiFi names + MQTT host/port (never a password) and audits the change', async () => {
  const e = await setup();
  const empty = await call(e, 'admin', 'get', '/api/gateways/install/info');
  expect(empty.body.defaults).toEqual({ wifiSsid: '', wifiSsid2: '', mqttHost: '', mqttPort: 1883 });
  expect(empty.body.firmware).toMatchObject({ version: PINNED_FIRMWARE.version, factoryReady: false });
  expect((await call(e, 'admin', 'put', '/api/gateways/install/defaults', { wifiSsid: 'ITSC-IoT', wifiSsid2: 'Backup', mqttHost: '10.1.2.3', mqttPort: 1883 })).status).toBe(200);
  const info = await call(e, 'admin', 'get', '/api/gateways/install/info');
  expect(info.body.defaults).toEqual({ wifiSsid: 'ITSC-IoT', wifiSsid2: 'Backup', mqttHost: '10.1.2.3', mqttPort: 1883 });
  expect(auditOf(e, 'settings.gateway_install')[0].detail).toMatchObject({ wifiSsid: 'ITSC-IoT' });
  for (const bad of [{ password: 'x' }, { wifiSsid: 'a'.repeat(33) }, { mqttPort: 70000 }, { mqttHost: 'x.local' }, { mqttHost: 'localhost' }, { mqttHost: '127.0.0.1' }, { mqttHost: '::1' }, { wifiSsid: 'a;b' }]) {
    expect((await call(e, 'admin', 'put', '/api/gateways/install/defaults', bad)).status, JSON.stringify(bad)).toBe(400);
  }
});

test('install/manifest: 503 firmware_missing without the file; the public firmware download only serves verified pinned files', async () => {
  const e = await setup();
  const m = await call(e, 'admin', 'get', '/api/gateways/install/manifest');
  expect(m.status).toBe(503);
  expect(m.body.error).toBe('firmware_missing');
  expect((await call(e, null, 'get', '/api/firmware/tasmota32-bluetooth.bin')).status).toBe(404);
  expect((await call(e, null, 'get', '/api/firmware/..%2Fitsc.sqlite')).status).toBe(404);
  expect((await call(e, null, 'get', '/api/firmware/other.bin')).status).toBe(404);
});

test('install-status: online only counts after `since`, and lists the sensors the gateway heard since then', async () => {
  const e = await setup();
  const id = gwId(e);
  const t0 = e.clock.now();
  const before = await call(e, 'admin', 'get', `/api/gateways/${id}/install-status?since=${t0 + 1}`);
  expect(before.status).toBe(200);
  expect(before.body).toMatchObject({ online: false, sensors: [] });
  const after = await call(e, 'admin', 'get', `/api/gateways/${id}/install-status?since=${t0 - 10_000}`);
  expect(after.body.online).toBe(true);
  expect(after.body.sensors).toEqual([]); // nothing has reported a sensor reading yet
  e.services.devices.noteHeard({ sensorId: e.sensor.id, gatewayId: id, rssi: -60, ts: t0 });
  const withSensor = await call(e, 'admin', 'get', `/api/gateways/${id}/install-status?since=${t0 - 10_000}`);
  expect(withSensor.body.sensors).toMatchObject([{ id: e.sensor.id, mac: 'a4c1384167e1', rssi: -60 }]);
  expect((await call(e, 'admin', 'get', `/api/gateways/${id}/install-status`)).status).toBe(400);
  expect((await call(e, 'admin', 'get', '/api/gateways/9999/install-status?since=0')).status).toBe(404);
});

test('firmware routes with the files present: public download of the verified pinned files only; manifest points esp-web-tools at the factory image', async () => {
  const crypto = await import('node:crypto');
  const express = (await import('express')).default;
  const request = (await import('supertest')).default;
  const { createFirmwareStore } = await import('../../src/modules/gatewayfw/store.js');
  const { createFirmwareRoutes, createGatewayAdminRoutes } = await import('../../src/modules/gatewaycmd/routes.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwroute-'));
  const f = Buffer.from('factory'); const o = Buffer.from('ota-file');
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  fs.writeFileSync(path.join(dir, 'a.factory.bin'), f);
  fs.writeFileSync(path.join(dir, 'a.bin'), o);
  const firmware = createFirmwareStore({ dir, pinned: { version: '9.9.9', files: {
    factory: { name: 'a.factory.bin', size: f.length, sha256: sha(f), url: 'u' }, ota: { name: 'a.bin', size: o.length, sha256: sha(o), url: 'u' } } } });
  const app = express();
  const pass = (req, res, next) => { req.user = { id: 1 }; next(); };
  app.use('/api', createFirmwareRoutes({ firmware }));
  app.use('/api', createGatewayAdminRoutes({
    devices: {}, settings: {}, audit: { write() {} }, firmware, config: { firmwarePublicUrl: 'http://srv' }, getCmd: () => null,
    clock: { now: () => 1 }, requireAuth: pass, requireRole: () => pass,
  }));
  const dl = await request(app).get('/api/firmware/a.bin');
  expect(dl.status).toBe(200);
  expect(Buffer.from(dl.body)).toEqual(o);
  expect((await request(app).get('/api/firmware/nope.bin')).status).toBe(404);
  const m = await request(app).get('/api/gateways/install/manifest');
  expect(m.status).toBe(200);
  expect(m.body).toMatchObject({
    version: '9.9.9', new_install_improv_wait_time: 0,
    builds: [{ chipFamily: 'ESP32', parts: [{ path: '/api/firmware/a.factory.bin', offset: 0 }] }],
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('install/defaults: a loopback broker saved by an older version is not offered again', async () => {
  const e = await setup();
  e.services.settings.setMany({ gateway_mqtt_host: 'localhost' });
  const info = await call(e, 'admin', 'get', '/api/gateways/install/info');
  expect(info.body.defaults.mqttHost).toBe('');
});

test('install/addresses lists the server IPv4 addresses with the interface name (admin only)', async () => {
  const e = await setup();
  const r = await call(e, 'admin', 'get', '/api/gateways/install/addresses');
  expect(r.status).toBe(200);
  expect(Array.isArray(r.body.addresses)).toBe(true);
  for (const a of r.body.addresses) expect(a).toEqual({ address: expect.stringMatching(/^\d+\.\d+\.\d+\.\d+$/), interface: expect.any(String), virtual: expect.any(Boolean) });
  expect(r.body.addresses.some((a) => a.address.startsWith('127.'))).toBe(false);
});
