import { test, expect, beforeEach, afterEach, vi } from 'vitest';
import net from 'node:net';
import fs from 'node:fs';
import mqtt from 'mqtt';
import { Aedes } from 'aedes';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { createEventBus } from '../../../src/core/eventBus.js';
import { systemClock } from '../../../src/core/clock.js';
import { createDevicesRepo } from '../../../src/modules/devices/repo.js';
import { createIngestService } from '../../../src/modules/ingest/service.js';

const fixture = fs.readFileSync(new URL('../../fixtures/tasmota-sensor.json', import.meta.url), 'utf8');
const silent = { info() {}, warn() {}, error() {}, debug() {} };

let aedes, server, url, db, devices, bus, ingest, pub, events;

beforeEach(async () => {
  aedes = await Aedes.createBroker();
  server = net.createServer(aedes.handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `mqtt://127.0.0.1:${server.address().port}`;
  db = openDb(':memory:');
  runMigrations(db);
  bus = createEventBus();
  devices = createDevicesRepo(db, { clock: systemClock });
  events = { reading: [], gw: [], mqtt: [] };
  bus.on('reading.corrected', (p) => events.reading.push(p));
  bus.on('gateway.status', (p) => events.gw.push(p));
  bus.on('mqtt.status', (p) => events.mqtt.push(p));
  ingest = createIngestService({ config: { mqttUrl: url }, devices, bus, clock: systemClock, logger: silent });
  await ingest.start();
  pub = await mqtt.connectAsync(url);
});

afterEach(async () => {
  await pub.endAsync();
  await ingest.stop();
  await new Promise((r) => aedes.close(r));
  await new Promise((r) => server.close(r));
});

test('fixture yields two reading.corrected events', async () => {
  await pub.publishAsync('tele/gw_1/SENSOR', fixture);
  await vi.waitFor(() => expect(events.reading).toHaveLength(2));
  expect(events.reading[0]).toMatchObject({ mac: 'a4c1384167e1', temp_raw: 24.7, temp: 24.7, humidity: 55.1, battery: 88, rssi: -71, sensorState: 'unassigned' });
  expect(events.reading[0].sensorId).toBeTypeOf('number');
  expect(ingest.status()).toMatchObject({ received: 2, rejected: 0, invalid: 0, connected: true });
  expect(ingest.status().lastMessageAt).toBeTypeOf('number');
});

test('sensor offset is applied to temp', async () => {
  const gw = devices.touchGateway('gw_1');
  const s = devices.ensureSensor({ mac: 'a4c1384167e1', gatewayId: gw.id, label: 'x' });
  devices.setSensorOffset(s.id, 0.5, 1);
  await pub.publishAsync('tele/gw_1/SENSOR', fixture);
  await vi.waitFor(() => expect(events.reading).toHaveLength(2));
  const r = events.reading.find((e) => e.mac === 'a4c1384167e1');
  expect(r.temp).toBe(25.2);
  expect(r.temp_raw).toBe(24.7);
});

test('disabled sensors do not emit', async () => {
  const gw = devices.touchGateway('gw_1');
  const s = devices.ensureSensor({ mac: 'a4c1384167e1', gatewayId: gw.id, label: 'x' });
  devices.updateSensor(s.id, { state: 'disabled' });
  await pub.publishAsync('tele/gw_1/SENSOR', fixture);
  await vi.waitFor(() => expect(events.reading).toHaveLength(1));
  expect(events.reading[0].mac).toBe('a4c138ea7953');
});

test('LWT Offline emits gateway.status online=false', async () => {
  await pub.publishAsync('tele/gw_1/LWT', 'Offline');
  await vi.waitFor(() => expect(events.gw).toHaveLength(1));
  expect(events.gw[0]).toMatchObject({ topic: 'gw_1', online: false });
  expect(devices.listGateways()[0].online).toBe(0);
});

test('bad gateway topic increments invalid without throwing', async () => {
  await pub.publishAsync('tele/bad topic!/SENSOR', fixture);
  await vi.waitFor(() => expect(ingest.status().invalid).toBe(1));
  expect(events.reading).toHaveLength(0);
});

test('out-of-range readings count as rejected', async () => {
  await pub.publishAsync('tele/gw_1/SENSOR', JSON.stringify({ MI_A4C1384167E1: { mac: 'a4c1384167e1', Temperature: 99 } }));
  await vi.waitFor(() => expect(ingest.status().rejected).toBe(1));
});

test('emits mqtt.status on connect', () => {
  expect(events.mqtt.some((e) => e.connected === true)).toBe(true);
});

test('a sensor pre-registered by the admin (POST /api/sensors) receives the data of its MAC under its own name', async () => {
  const pre = devices.createSensor({ mac: 'a4c1384167e1', name: 'โต๊ะกลาง', roomId: 1 });
  await pub.publishAsync('tele/gw_1/SENSOR', fixture);
  await vi.waitFor(() => expect(events.reading).toHaveLength(2));
  const mine = events.reading.find((r) => r.mac === 'a4c1384167e1');
  expect(mine).toMatchObject({ sensorId: pre.id, sensorState: 'active' });
  expect(devices.getSensor(pre.id)).toMatchObject({ name: 'โต๊ะกลาง', room_id: 1, state: 'active' });
  expect(devices.getSensor(pre.id).gateway_id).toBeTypeOf('number');
});

const payload = (mac, temp, rssi, extra = {}) => JSON.stringify({ [`MI_${mac.toUpperCase()}`]: { mac, Temperature: temp, Humidity: 50, Battery: 90, RSSI: rssi, ...extra } });

test('the same sensor heard by two gateways counts once, and both gateways are remembered with their RSSI', async () => {
  await pub.publishAsync('tele/gw_1/SENSOR', payload('a4c1384167e1', 24.5, -80));
  await vi.waitFor(() => expect(events.reading).toHaveLength(1));
  await pub.publishAsync('tele/gw_2/SENSOR', payload('a4c1384167e1', 24.5, -60));
  await vi.waitFor(() => expect(ingest.status().received).toBe(2));
  await new Promise((r) => setTimeout(r, 50));
  expect(events.reading).toHaveLength(1);
  expect(ingest.status()).toMatchObject({ received: 2, duplicates: 1 });
  const sensor = devices.getSensorByMac('a4c1384167e1');
  const heard = devices.listSensorGateways(sensor.id);
  expect(heard.map((h) => [h.topic, h.rssi]).sort()).toEqual([['gw_1', -80], ['gw_2', -60]]);
  // the sensor is attributed to the gateway with the stronger signal, although it spoke second
  expect(heard.find((h) => h.used).topic).toBe('gw_2');
});

test('the other gateway reporting a CHANGED value is a new reading', async () => {
  await pub.publishAsync('tele/gw_1/SENSOR', payload('a4c1384167e1', 24.5, -80));
  await vi.waitFor(() => expect(events.reading).toHaveLength(1));
  await pub.publishAsync('tele/gw_2/SENSOR', payload('a4c1384167e1', 24.6, -60));
  await vi.waitFor(() => expect(events.reading).toHaveLength(2));
  expect(events.reading[1].temp_raw).toBe(24.6);
});

test('a stale value repeated by the same gateway inside the window is dropped; after the window it counts again', async () => {
  await ingest.stop(); // use a service with a controllable clock instead of the shared one
  let t = 1_000_000;
  const ing = createIngestService({ config: { mqttUrl: url }, devices, bus, clock: { now: () => t }, logger: silent });
  await ing.start();
  try {
    await pub.publishAsync('tele/gw_9/SENSOR', payload('a4c138000009', 22, -70));
    await vi.waitFor(() => expect(events.reading).toHaveLength(1));
    t += 5000;
    await pub.publishAsync('tele/gw_9/SENSOR', payload('a4c138000009', 22, -70));
    await vi.waitFor(() => expect(ing.status().duplicates).toBe(1));
    t += 30_000;
    await pub.publishAsync('tele/gw_9/SENSOR', payload('a4c138000009', 22, -70));
    await vi.waitFor(() => expect(events.reading).toHaveLength(2));
    expect(ing.status().duplicates).toBe(1);
  } finally {
    await ing.stop();
  }
});

test('MQTT credentials from the config are used to connect (a broker that demands them refuses without)', async () => {
  const seen = [];
  const fakeConnect = (u, opts) => { seen.push(opts); return { on() {}, subscribe() {}, end(_f, _o, cb) { cb?.(); } }; };
  const ing = createIngestService({ config: { mqttUrl: url, mqttUsername: 'backend', mqttPassword: 'pw' }, devices, bus, clock: systemClock, logger: silent, mqttConnect: fakeConnect });
  ing.start();
  expect(seen[0]).toMatchObject({ username: 'backend', password: 'pw' });
  await ing.stop();
});

test('stat/<gateway>/<suffix> replies become gateway.stat bus events (t14 remote settings); other stat topics are ignored', async () => {
  const stats = [];
  bus.on('gateway.stat', (p) => stats.push(p));
  await pub.publishAsync('stat/gw_1/RESULT', '{"TelePeriod":60}');
  await pub.publishAsync('stat/gw_1/STATUS0', '{"StatusFWR":{"Version":"16.0.0"}}');
  await vi.waitFor(() => expect(stats).toHaveLength(2));
  expect(stats[0]).toEqual({ topic: 'gw_1', suffix: 'RESULT', text: '{"TelePeriod":60}' });
  expect(stats[1].suffix).toBe('STATUS0');
  // a reply must not mark the gateway as seen / create it
  expect(devices.listGateways().map((g) => g.topic)).not.toContain('gw_1');
});

test('publish() sends a command to the broker; a gateway subscribed to its cmnd/ topic receives it', async () => {
  const got = [];
  await pub.subscribeAsync('cmnd/gw_1/#');
  pub.on('message', (t, m) => got.push([t, m.toString()]));
  await ingest.publish('cmnd/gw_1/TelePeriod', '120');
  await vi.waitFor(() => expect(got).toEqual([['cmnd/gw_1/TelePeriod', '120']]));
  expect(ingest.isConnected()).toBe(true);
});

test('publish() rejects when the broker is not connected', async () => {
  const fake = createIngestService({ config: { mqttUrl: 'mqtt://x' }, devices, bus, clock: systemClock, logger: silent,
    mqttConnect: () => ({ on(ev, cb) { if (ev === 'error') setImmediate(() => cb(new Error('down'))); }, subscribe() {}, end(_f, _o, cb) { cb?.(); } }) });
  await fake.start();
  await expect(fake.publish('cmnd/gw/Status', '0')).rejects.toThrow('mqtt_not_connected');
});
