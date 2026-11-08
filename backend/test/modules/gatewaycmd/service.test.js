import { test, expect, vi, beforeEach } from 'vitest';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { createEventBus } from '../../../src/core/eventBus.js';
import { createFakeClock } from '../../../src/core/clock.js';
import { createDevicesRepo } from '../../../src/modules/devices/repo.js';
import { createGatewayCommands } from '../../../src/modules/gatewaycmd/service.js';
import { verifyMqttPassword } from '../../../src/modules/gatewayauth/password.js';

let bus, clock, published, svc, replyWith, db, devices, promoted;
const STATUS0 = JSON.stringify({
  StatusFWR: { Version: '16.0.0(tasmota32-bluetooth)' },
  StatusNET: { IPAddress: '10.9.8.7', Hostname: 'esp' },
  StatusSTS: { UptimeSec: 100, Wifi: { SSId: 'ITSC-IoT', RSSI: 80, Signal: -60 } },
  StatusLOG: { TelePeriod: 60 },
});

// A fake Tasmota: answers every published command with replyWith(topic, payload) -> [suffix, text] | null.
beforeEach(() => {
  bus = createEventBus();
  clock = createFakeClock(1_000_000);
  published = [];
  promoted = [];
  db = openDb(':memory:');
  runMigrations(db);
  devices = createDevicesRepo(db, { clock });
  replyWith = () => null;
  const publish = vi.fn(async (topic, payload) => {
    published.push({ topic, payload });
    const m = /^cmnd\/([^/]+)\//.exec(topic);
    const r = replyWith(topic, payload);
    if (r) setImmediate(() => bus.emit('gateway.stat', { topic: m[1], suffix: r[0], text: r[1] }));
  });
  svc = createGatewayCommands({
    bus, publish, devices, clock, timeoutMs: 60, rate: { max: 3, windowMs: 60_000 },
    onMqttPasswordApplied: (g) => promoted.push(g.topic),
  });
  svc.start();
});

test('refreshStatus publishes cmnd/<topic>/Status 0, reads stat/<topic>/STATUS0 and keeps it for the page', async () => {
  replyWith = (t, p) => (t === 'cmnd/gw1/Status' && p === '0' ? ['STATUS0', STATUS0] : null);
  const s = await svc.refreshStatus('gw1');
  expect(published).toEqual([{ topic: 'cmnd/gw1/Status', payload: '0' }]);
  expect(s).toMatchObject({ version: '16.0.0(tasmota32-bluetooth)', ip: '10.9.8.7', ssid: 'ITSC-IoT', signalDbm: -60, uptimeS: 100, telePeriod: 60, at: 1_000_000 });
  expect(svc.lastStatus('gw1')).toEqual(s);
  expect(svc.lastStatus('other')).toBeNull();
});

test('no reply within the timeout -> no_reply', async () => {
  await expect(svc.refreshStatus('gw1')).rejects.toThrow('no_reply');
});

test('a reply from another gateway or for another command is ignored', async () => {
  const p = svc.refreshStatus('gw1');
  await new Promise((r) => setImmediate(r));
  bus.emit('gateway.stat', { topic: 'gw2', suffix: 'STATUS0', text: STATUS0 });
  bus.emit('gateway.stat', { topic: 'gw1', suffix: 'RESULT', text: '{"Foo":1}' });
  await expect(p).rejects.toThrow('no_reply');
});

test('setTelePeriod sends TelePeriod <n> and checks the echoed value; out of range is refused before anything is sent', async () => {
  replyWith = (t, p) => ['RESULT', JSON.stringify({ TelePeriod: Number(p) })];
  await expect(svc.setTelePeriod('gw1', 120)).resolves.toEqual({ telePeriod: 120 });
  expect(published.at(-1)).toEqual({ topic: 'cmnd/gw1/TelePeriod', payload: '120' });
  published.length = 0;
  await expect(svc.setTelePeriod('gw1', 5)).rejects.toThrow('tele_period_invalid');
  await expect(svc.setTelePeriod('gw1', 3601)).rejects.toThrow('tele_period_invalid');
  expect(published).toHaveLength(0);
  replyWith = () => ['RESULT', '{"TelePeriod":300}']; // device kept another value
  await expect(svc.setTelePeriod('gw1', 90)).rejects.toThrow('rejected');
});

test('restart sends Restart 1 and accepts the Restarting reply', async () => {
  replyWith = () => ['RESULT', '{"Restart":"Restarting"}'];
  await svc.restart('gw1');
  expect(published[0]).toEqual({ topic: 'cmnd/gw1/Restart', payload: '1' });
});

test('upgrade sets OtaUrl then Upgrade 1 (OTA to the pinned build on our server)', async () => {
  replyWith = (t) => ['RESULT', t.endsWith('/OtaUrl') ? '{"OtaUrl":"http://srv/x.bin"}' : '{"Upgrade":"Version 16.0.0 from http://srv/x.bin"}'];
  await svc.upgrade('gw1', { url: 'http://srv/api/firmware/tasmota32-bluetooth.bin' });
  expect(published.map((p) => [p.topic, p.payload])).toEqual([
    ['cmnd/gw1/OtaUrl', 'http://srv/api/firmware/tasmota32-bluetooth.bin'],
    ['cmnd/gw1/Upgrade', '1'],
  ]);
  await expect(svc.upgrade('gw1', { url: `http://${'a'.repeat(100)}` })).rejects.toThrow('ota_url_too_long'); // Tasmota limit: 100 chars
});

test('changeWifi: reads the current SSID, keeps it as SSID2 with the old password, the new one becomes SSID1', async () => {
  replyWith = (t) => (t.endsWith('/Status') ? ['STATUS0', STATUS0] : ['RESULT', '{"Password1":"****"}']);
  const r = await svc.changeWifi('gw1', { ssid: 'NewNet', password: 'new-pass-1234', keepOld: { password: 'old-pass-1234' } });
  expect(r).toEqual({ previousSsid: 'ITSC-IoT', keptOld: true });
  const bl = published.find((p) => p.topic === 'cmnd/gw1/Backlog');
  expect(bl.payload).toBe('SSId2 ITSC-IoT; Password2 old-pass-1234; SSId1 NewNet; Password1 new-pass-1234');
});

test('changeWifi without a way back needs an explicit keepOld:null; a bad value is refused before anything is sent', async () => {
  replyWith = () => ['RESULT', '{"Password1":"****"}'];
  await svc.changeWifi('gw1', { ssid: 'NewNet', password: 'new-pass-1234', keepOld: null });
  expect(published.at(-1).payload).toBe('SSId1 NewNet; Password1 new-pass-1234');
  published.length = 0;
  await expect(svc.changeWifi('gw1', { ssid: 'a;b', password: 'new-pass-1234', keepOld: null })).rejects.toThrow('value_forbidden_char');
  expect(published).toHaveLength(0);
});

test('commands to one gateway are limited (3 per minute here) -> rate_limited; another gateway is not affected; the window slides', async () => {
  replyWith = () => ['RESULT', '{"Restart":"Restarting"}'];
  await svc.restart('gw1'); await svc.restart('gw1'); await svc.restart('gw1');
  await expect(svc.restart('gw1')).rejects.toThrow('rate_limited');
  await expect(svc.restart('gw2')).resolves.toBeDefined();
  await clock.advance(61_000);
  await expect(svc.restart('gw1')).resolves.toBeDefined();
});

test('commands to the same gateway run one at a time (a reply is never matched to the wrong command)', async () => {
  const order = [];
  replyWith = (t) => { order.push(t); return ['RESULT', t.endsWith('Restart') ? '{"Restart":"Restarting"}' : '{"TelePeriod":30}']; };
  const [a, b] = await Promise.all([svc.restart('gw1'), svc.setTelePeriod('gw1', 30)]);
  expect(a).toBeDefined();
  expect(b).toEqual({ telePeriod: 30 });
  expect(order).toEqual(['cmnd/gw1/Restart', 'cmnd/gw1/TelePeriod']);
});

test('unavailable when there is no MQTT publisher', async () => {
  const off = createGatewayCommands({ bus, publish: null, devices, clock });
  await expect(off.restart('gw1')).rejects.toThrow('unavailable');
});

test('a Backlog answers once per command: the late answers of one command never complete the next command (matched by JSON key)', async () => {
  const tick = () => new Promise((r) => setImmediate(r));
  const p = svc.changeWifi('gw1', { ssid: 'NewNet', password: 'new-pass-1234', keepOld: null }); // Backlog SSId1 ..; Password1 ..
  await tick();
  bus.emit('gateway.stat', { topic: 'gw1', suffix: 'RESULT', text: '{"SSId1":"NewNet"}' }); // first of two: not done yet
  await tick();
  let done = false;
  p.then(() => { done = true; });
  await tick();
  expect(done).toBe(false);
  bus.emit('gateway.stat', { topic: 'gw1', suffix: 'RESULT', text: '{"Password1":"****"}' });
  await p;
  const t = svc.setTelePeriod('gw1', 30);
  await tick();
  bus.emit('gateway.stat', { topic: 'gw1', suffix: 'RESULT', text: '{"Password1":"****"}' }); // a late answer of the Backlog
  bus.emit('gateway.stat', { topic: 'gw1', suffix: 'RESULT', text: '{"TelePeriod":30}' });
  await expect(t).resolves.toEqual({ telePeriod: 30 });
});

test('an "Unknown command" answer ({"Command":"Unknown"}) completes the waiting command so it is reported as rejected, not as a timeout', async () => {
  replyWith = () => ['RESULT', '{"Command":"Unknown"}'];
  await expect(svc.setTelePeriod('gw1', 30)).rejects.toThrow('rejected');
});

test('changeMqttPassword: stores the new password as pending and sends it; an Online alone does not promote it (the old password may still be in use)', async () => {
  const g = devices.createGateway({ topic: 'gw1' });
  devices.setGatewayMqttPassword(g.id, 'old-password-1234');
  replyWith = () => ['RESULT', '{"MqttPassword":"****"}'];
  const r = await svc.changeMqttPassword(g.id);
  expect(r.state).toBe('pending');
  const sent = published.find((p) => p.topic === 'cmnd/gw1/Backlog').payload;
  const pw = /^MqttPassword (\S+)$/.exec(sent)[1];
  expect(pw).toMatch(/^[A-Za-z0-9_-]{24,}$/);
  const hashes = devices.getMqttHashesByTopic('gw1');
  expect(hashes.some((h) => verifyMqttPassword(pw, h))).toBe(true);
  expect(hashes.some((h) => verifyMqttPassword('old-password-1234', h))).toBe(true);
  bus.emit('gateway.status', { gatewayId: g.id, topic: 'gw1', online: true });
  expect(devices.getMqttHashesByTopic('gw1')).toHaveLength(2);
  expect(promoted).toEqual([]);
});

test('Mosquitto: after export-mqtt only the new password is valid, so an Online then promotes it - also after a backend restart (state is in the database)', async () => {
  const g = devices.createGateway({ topic: 'gw1' });
  devices.setGatewayMqttPassword(g.id, 'old-password-1234');
  replyWith = () => ['RESULT', '{"MqttPassword":"****"}'];
  await svc.changeMqttPassword(g.id);
  svc.stop();
  devices.markMqttPendingExported(); // `npm run export-mqtt` ran
  const restarted = createGatewayCommands({ bus, publish: null, devices, clock, onMqttPasswordApplied: (x) => promoted.push(x.topic) }); // a fresh process
  restarted.start();
  bus.emit('gateway.status', { gatewayId: g.id, topic: 'gw1', online: false });
  expect(devices.getMqttHashesByTopic('gw1')).toHaveLength(2);
  bus.emit('gateway.status', { gatewayId: g.id, topic: 'gw1', online: true });
  expect(devices.getMqttHashesByTopic('gw1')).toHaveLength(1);
  expect(promoted).toEqual(['gw1']);
  bus.emit('gateway.status', { gatewayId: g.id, topic: 'gw1', online: true });
  expect(promoted).toEqual(['gw1']);
  restarted.stop();
});

test('the broker promoted the password at login (dev broker): the next Online audits it once, and cancel is then refused (false) instead of locking the gateway out', async () => {
  const g = devices.createGateway({ topic: 'gw1' });
  devices.setGatewayMqttPassword(g.id, 'old-password-1234');
  replyWith = () => ['RESULT', '{"MqttPassword":"****"}'];
  await svc.changeMqttPassword(g.id);
  devices.promoteGatewayMqttPending(g.id); // what dbAuth does when the gateway logs in with the new password
  bus.emit('gateway.status', { gatewayId: g.id, topic: 'gw1', online: true });
  expect(promoted).toEqual(['gw1']);
  expect(svc.cancelMqttPasswordChange(g.id)).toBe(false);
  expect(devices.getMqttHashesByTopic('gw1')).toHaveLength(1);
});

test('changeMqttPassword: no password yet -> no_password; no reply -> the pending password is KEPT (the gateway may have applied it), Online does not promote', async () => {
  const g = devices.createGateway({ topic: 'gw1' });
  await expect(svc.changeMqttPassword(g.id)).rejects.toThrow('no_password');
  devices.setGatewayMqttPassword(g.id, 'old-password-1234');
  replyWith = () => null; // gateway does not answer
  await expect(svc.changeMqttPassword(g.id)).rejects.toThrow('no_reply');
  expect(devices.getMqttHashesByTopic('gw1')).toHaveLength(2);
  bus.emit('gateway.status', { gatewayId: g.id, topic: 'gw1', online: true });
  expect(devices.getMqttHashesByTopic('gw1')).toHaveLength(2);
  expect(promoted).toEqual([]);
});

test('cancelMqttPasswordChange drops the pending password', async () => {
  const g = devices.createGateway({ topic: 'gw1' });
  devices.setGatewayMqttPassword(g.id, 'old-password-1234');
  replyWith = () => ['RESULT', '{"MqttPassword":"****"}'];
  await svc.changeMqttPassword(g.id);
  expect(svc.cancelMqttPasswordChange(g.id)).toBe(true);
  expect(devices.getMqttHashesByTopic('gw1')).toHaveLength(1);
  expect(svc.cancelMqttPasswordChange(g.id)).toBe(false);
});
