import { test, expect, beforeEach, afterEach, vi } from 'vitest';
import net from 'node:net';
import fs from 'node:fs';
import mqtt from 'mqtt';
import { Aedes } from 'aedes';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { createEventBus } from '../../../src/core/eventBus.js';
import { systemClock } from '../../../src/core/clock.js';
import { createDevicesRepo } from '../../../src/modules/devices/repo.js';
import { createIncidentsService } from '../../../src/modules/incidents/service.js';
import { createDeviceLifecycle } from '../../../src/modules/devices/lifecycle.js';
import { createAuditLog } from '../../../src/modules/audit/log.js';
import { createIngestService } from '../../../src/modules/ingest/service.js';

const fixture = fs.readFileSync(new URL('../../fixtures/tasmota-sensor.json', import.meta.url), 'utf8');
const silent = { info() {}, warn() {}, error() {}, debug() {} };

let aedes, server, db, devices, bus, ingest, pub, events, lifecycle, audit;

beforeEach(async () => {
  aedes = await Aedes.createBroker();
  server = net.createServer(aedes.handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `mqtt://127.0.0.1:${server.address().port}`;
  db = openDb(':memory:');
  runMigrations(db);
  bus = createEventBus();
  devices = createDevicesRepo(db, { clock: systemClock });
  lifecycle = createDeviceLifecycle({ db, devices, incidents: createIncidentsService({ db, bus, clock: systemClock }) });
  audit = createAuditLog(db);
  events = { reading: [], gw: [] };
  bus.on('reading.corrected', (p) => events.reading.push(p));
  bus.on('gateway.status', (p) => events.gw.push(p));
  ingest = createIngestService({ config: { mqttUrl: url }, devices, bus, clock: systemClock, logger: silent, audit });
  await ingest.start();
  pub = await mqtt.connectAsync(url);
});

afterEach(async () => {
  await pub.endAsync();
  await ingest.stop();
  await new Promise((r) => aedes.close(r));
  await new Promise((r) => server.close(r));
});

test('a soft-deleted sensor that is heard again reappears exactly like a first discovery (t22)', async () => {
  const gw = devices.touchGateway('gw_1');
  const s = devices.ensureSensor({ mac: 'a4c1384167e1', gatewayId: gw.id, label: 'x' });
  devices.updateSensor(s.id, { name: 'โต๊ะ', roomId: 1, x_m: 1, y_m: 1, state: 'active' });
  lifecycle.deleteSensor(s.id, null);
  expect(devices.getSensor(s.id).deleted_at).not.toBeNull(); // registered => soft
  expect(devices.listSensors().map((x) => x.mac)).not.toContain('a4c1384167e1');
  await pub.publishAsync('tele/gw_1/SENSOR', fixture);
  await vi.waitFor(() => expect(events.reading).toHaveLength(2)); // both MACs of the fixture are stored
  expect(db.prepare('SELECT COUNT(*) AS n FROM sensors WHERE mac = ?').get('a4c1384167e1').n).toBe(1);
  const back = devices.getSensor(s.id);
  expect(back).toMatchObject({ deleted_at: null, registered: 0, room_id: null, x_m: null, y_m: null, state: 'unassigned' });
  expect(back.name).not.toBe('โต๊ะ');
  expect(events.reading.map((r) => r.mac)).toContain('a4c1384167e1');
  const rediscovered = audit.list({ limit: 10, action: 'devices.sensor.rediscover' });
  expect(rediscovered).toHaveLength(1);
  expect(JSON.stringify(rediscovered[0].detail)).toContain('gw_1'); // the gateway by name, not an id
  expect(JSON.stringify(rediscovered[0].detail)).not.toContain('gatewayId');
  expect(devices.listSensors().map((x) => x.mac)).toContain('a4c1384167e1');
});

test('ingest does not look a sensor up by MAC per reading (ensureSensor tells whether it was rediscovered)', async () => {
  const spy = vi.spyOn(devices, 'getSensorByMac');
  await pub.publishAsync('tele/gw_1/SENSOR', fixture);
  await vi.waitFor(() => expect(events.reading.length).toBeGreaterThan(0));
  expect(spy).not.toHaveBeenCalled();
});

test('a deleted sensor nobody hears stays hidden', async () => {
  const gw = devices.touchGateway('gw_1');
  const s = devices.ensureSensor({ mac: 'a4c138000999', gatewayId: gw.id, label: 'x' });
  lifecycle.deleteSensor(s.id, null);
  await pub.publishAsync('tele/gw_1/SENSOR', fixture); // other MACs only
  await vi.waitFor(() => expect(events.reading.length).toBeGreaterThan(0));
  expect(devices.getSensor(s.id).deleted_at).not.toBeNull();
  expect(devices.listSensors().map((x) => x.mac)).not.toContain('a4c138000999');
});

test('a deleted gateway that publishes again appears as a NEW unknown gateway; the deleted one stays hidden and unrevived', async () => {
  const gw = devices.touchGateway('gw_1');
  lifecycle.deleteGateway(gw.id, null);
  expect(devices.listGateways()).toEqual([]);
  await pub.publishAsync('tele/gw_1/SENSOR', fixture);
  await vi.waitFor(() => expect(events.reading.length).toBeGreaterThan(0));
  const list = devices.listGateways();
  expect(list.map((g) => g.topic)).toEqual(['gw_1']);
  expect(list[0].id).not.toBe(gw.id);
  expect(devices.getGateway(gw.id)).toBeUndefined();
  expect(audit.list({ limit: 10, action: 'devices.gateway.revive' })).toHaveLength(0);
});

test('LWT from a deleted gateway topic also creates a new unknown gateway, never the deleted one', async () => {
  const gw = devices.touchGateway('gw_1');
  lifecycle.deleteGateway(gw.id, null);
  await pub.publishAsync('tele/gw_1/LWT', 'Online');
  await vi.waitFor(() => expect(events.gw).toHaveLength(1));
  expect(events.gw[0].gatewayId).not.toBe(gw.id);
  expect(devices.listGateways().map((g) => g.topic)).toEqual(['gw_1']);
});
