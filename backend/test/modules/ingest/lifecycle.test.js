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
  events = { reading: [], gw: [], revived: [] };
  bus.on('reading.corrected', (p) => events.reading.push(p));
  bus.on('gateway.status', (p) => events.gw.push(p));
  bus.on('gateway.revived', (p) => events.revived.push(p));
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

test('a soft-deleted sensor is ignored by ingest and is not re-created as a new discovery', async () => {
  const gw = devices.touchGateway('gw_1');
  const s = devices.ensureSensor({ mac: 'a4c1384167e1', gatewayId: gw.id, label: 'x' });
  lifecycle.deleteSensor(s.id, null);
  expect(devices.getSensor(s.id).deleted_at).not.toBeNull(); // discovered => soft
  await pub.publishAsync('tele/gw_1/SENSOR', fixture);
  await vi.waitFor(() => expect(events.reading).toHaveLength(1)); // only the other MAC in the fixture
  expect(events.reading[0].mac).toBe('a4c138ea7953');
  expect(db.prepare('SELECT COUNT(*) AS n FROM sensors WHERE mac = ?').get('a4c1384167e1').n).toBe(1);
  expect(devices.listSensors().map((x) => x.mac)).not.toContain('a4c1384167e1');
});

test('a retired gateway that sends data is revived automatically, with an audit entry by the system', async () => {
  const gw = devices.touchGateway('gw_1');
  lifecycle.retireGateway(gw.id, null);
  expect(devices.listGateways()).toEqual([]);
  await pub.publishAsync('tele/gw_1/SENSOR', fixture);
  await vi.waitFor(() => expect(events.reading.length).toBeGreaterThan(0));
  expect(devices.listGateways().map((g) => g.topic)).toEqual(['gw_1']);
  expect(devices.listGateways({ retired: true })).toEqual([]);
  expect(events.revived).toEqual([{ gatewayId: gw.id, topic: 'gw_1' }]);
  const a = audit.list({ limit: 10, action: 'devices.gateway.revive' });
  expect(a).toHaveLength(1);
  expect(a[0]).toMatchObject({ user_id: null, detail: { id: gw.id, topic: 'gw_1', reason: 'data_received' } });
  // second message: no second audit entry
  await pub.publishAsync('tele/gw_1/SENSOR', fixture);
  // (an identical repeat inside the dedupe window is not a new reading, but it is still received)
  await vi.waitFor(() => expect(ingest.status().received).toBeGreaterThan(2));
  expect(audit.list({ limit: 10, action: 'devices.gateway.revive' })).toHaveLength(1);
});

test('LWT Offline from a retired gateway does not revive it; LWT Online does', async () => {
  const gw = devices.touchGateway('gw_1');
  lifecycle.retireGateway(gw.id, null);
  await pub.publishAsync('tele/gw_1/LWT', 'Offline');
  await new Promise((r) => setTimeout(r, 150));
  expect(devices.listGateways()).toEqual([]);
  expect(events.gw).toEqual([]);
  await pub.publishAsync('tele/gw_1/LWT', 'Online');
  await vi.waitFor(() => expect(events.gw).toHaveLength(1));
  expect(devices.listGateways().map((g) => g.topic)).toEqual(['gw_1']);
  expect(audit.list({ limit: 10, action: 'devices.gateway.revive' })).toHaveLength(1);
});
