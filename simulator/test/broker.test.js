import { test, expect, afterEach } from 'vitest';
import mqtt from 'mqtt';
import { startDevBroker } from '../src/broker.js';
import { createMqttAuthenticator } from '../../backend/src/modules/gatewayauth/authenticator.js';
import { canPublish, canSubscribe } from '../../backend/src/modules/gatewayauth/acl.js';
import { hashMqttPassword } from '../../backend/src/modules/gatewayauth/password.js';

const hashes = { gw_a: hashMqttPassword('pass-a'), gw_b: hashMqttPassword('pass-b') };
const authenticator = createMqttAuthenticator({ lookupHash: (u) => hashes[u] ?? null, backend: { username: 'backend', password: 'pass-be' } });
const auth = { ...authenticator, canPublish, canSubscribe };

let broker;
const clients = [];
afterEach(async () => {
  for (const c of clients.splice(0)) await c.endAsync(true).catch(() => {});
  await broker?.close();
  broker = null;
});
const url = () => `mqtt://127.0.0.1:${broker.port}`;
const connect = (opts) => { const c = mqtt.connect(url(), { reconnectPeriod: 0, ...opts }); clients.push(c); return c; };
const connected = (c) => new Promise((resolve, reject) => { c.once('connect', () => resolve(true)); c.once('error', (e) => resolve(e)); c.once('close', () => resolve(false)); setTimeout(() => reject(new Error('timeout')), 3000); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('without auth the dev broker stays open (npm run dev:all keeps working)', async () => {
  broker = await startDevBroker({ port: 0 });
  const c = connect({});
  expect(await connected(c)).toBe(true);
});

test('with auth: anonymous and wrong passwords are refused, right ones connect', async () => {
  broker = await startDevBroker({ port: 0, auth });
  expect(await connected(connect({}))).not.toBe(true);
  expect(await connected(connect({ username: 'gw_a', password: 'nope' }))).not.toBe(true);
  expect(await connected(connect({ username: 'unknown', password: 'pass-a' }))).not.toBe(true);
  expect(await connected(connect({ username: 'gw_a', password: 'pass-a' }))).toBe(true);
  expect(await connected(connect({ username: 'backend', password: 'pass-be' }))).toBe(true);
});

test('a gateway publishes its own tele/ topic and the backend receives it; another gateway topic is not delivered', async () => {
  broker = await startDevBroker({ port: 0, auth });
  const be = connect({ username: 'backend', password: 'pass-be' });
  await connected(be);
  await be.subscribeAsync('tele/+/SENSOR');
  const got = [];
  be.on('message', (t, m) => got.push([t, m.toString()]));

  const a = connect({ username: 'gw_a', password: 'pass-a' });
  await connected(a);
  await a.publishAsync('tele/gw_a/SENSOR', 'mine');
  await wait(150);
  expect(got).toEqual([['tele/gw_a/SENSOR', 'mine']]);

  // gw_a pretends to be gw_b: the message is dropped (not delivered)
  await a.publishAsync('tele/gw_b/SENSOR', 'spoofed').catch(() => {});
  await wait(150);
  expect(got).toEqual([['tele/gw_a/SENSOR', 'mine']]);
});

test('a forbidden publish is DROPPED silently like Mosquitto — the gateway stays connected (Tasmota publishes tasmota/discovery/... on every connect; disconnecting it caused an Online/Offline loop every second)', async () => {
  broker = await startDevBroker({ port: 0, auth });
  const be = connect({ username: 'backend', password: 'pass-be' });
  await connected(be);
  await be.subscribeAsync('tele/+/+');
  const got = [];
  be.on('message', (t, m) => got.push([t, m.toString()]));
  const a = connect({ username: 'gw_a', password: 'pass-a', will: { topic: 'tele/gw_a/LWT', payload: 'Offline', retain: true } });
  await connected(a);
  let closed = false;
  a.on('close', () => { closed = true; });
  await a.publishAsync('tasmota/discovery/AABBCC/config', '{}', { retain: true }).catch(() => {});
  await a.publishAsync('tele/gw_b/SENSOR', 'spoofed').catch(() => {});
  await a.publishAsync('tele/gw_a/SENSOR', 'after');
  await wait(300);
  expect(closed).toBe(false);
  expect(got).toEqual([['tele/gw_a/SENSOR', 'after']]); // no LWT Offline, nothing forbidden delivered

  // the forbidden retained message was not stored either: a new subscriber gets nothing for it
  const be2 = connect({ username: 'backend', password: 'pass-be' });
  await connected(be2);
  const got2 = [];
  be2.on('message', (t) => got2.push(t));
  await be2.subscribeAsync('tele/gw_b/+');
  await wait(150);
  expect(got2).toEqual([]);
});

test('subscribe ACL: the backend cannot read everything, a gateway cannot read telemetry (SUBACK failure 0x80)', async () => {
  broker = await startDevBroker({ port: 0, auth });
  const be = connect({ username: 'backend', password: 'pass-be' });
  await connected(be);
  await expect(be.subscribeAsync('#')).rejects.toThrow(/Subscribe error/);
  await expect(be.subscribeAsync('tele/+/LWT')).resolves.toBeTruthy();
  const a = connect({ username: 'gw_a', password: 'pass-a' });
  await connected(a);
  await expect(a.subscribeAsync('tele/#')).rejects.toThrow(/Subscribe error/);
  await expect(a.subscribeAsync('cmnd/gw_a/#')).resolves.toBeTruthy();
  await expect(a.subscribeAsync('cmnd/gw_b/#')).rejects.toThrow(/Subscribe error/);
});
