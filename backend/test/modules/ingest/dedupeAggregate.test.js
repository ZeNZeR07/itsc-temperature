import { test, expect, vi } from 'vitest';
import net from 'node:net';
import mqtt from 'mqtt';
import { Aedes } from 'aedes';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { createEventBus } from '../../../src/core/eventBus.js';
import { createFakeClock } from '../../../src/core/clock.js';
import { createDevicesRepo } from '../../../src/modules/devices/repo.js';
import { createIngestService } from '../../../src/modules/ingest/service.js';
import { createRawWriter } from '../../../src/modules/storage/rawWriter.js';
import { createAggregator } from '../../../src/modules/storage/aggregator.js';

const silent = { info() {}, warn() {}, error() {}, debug() {} };
const MIN = 60_000;
const msg = (temp, rssi) => JSON.stringify({ MI_A4C1384167E1: { mac: 'a4c1384167e1', Temperature: temp, Humidity: 50, Battery: 90, RSSI: rssi } });

test('two gateways hearing one sensor: readings_raw and readings_1m count each measurement once', async () => {
  const aedes = await Aedes.createBroker();
  const server = net.createServer(aedes.handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `mqtt://127.0.0.1:${server.address().port}`;
  const db = openDb(':memory:');
  runMigrations(db);
  const bus = createEventBus();
  const t0 = Math.floor(Date.UTC(2026, 10, 3, 3, 0, 0) / MIN) * MIN;
  const clock = createFakeClock(t0 + 1000);
  const devices = createDevicesRepo(db, { clock });
  const raw = createRawWriter({ db, bus, clock, logger: silent });
  const agg = createAggregator({ db, bus, clock });
  const ingest = createIngestService({ config: { mqttUrl: url }, devices, bus, clock, logger: silent });
  raw.start();
  await ingest.start();
  const pub = await mqtt.connectAsync(url);
  try {
    // 3 measurements in the minute; every one is heard by both gateways (the second a few seconds later)
    const values = [24.0, 24.2, 24.4];
    for (const [i, temp] of values.entries()) {
      await pub.publishAsync('tele/gw_1/SENSOR', msg(temp, -80));
      await vi.waitFor(() => expect(ingest.status().received).toBe(i * 2 + 1));
      await clock.advance(3000);
      await pub.publishAsync('tele/gw_2/SENSOR', msg(temp, -60));
      await vi.waitFor(() => expect(ingest.status().received).toBe(i * 2 + 2));
      await clock.advance(10_000);
    }
    await clock.advance(2000);
    raw.stop();
    agg.closeMinute(t0);
    expect(ingest.status().duplicates).toBe(3);
    expect(db.prepare('SELECT COUNT(*) AS n FROM readings_raw').get().n).toBe(3);
    const m = db.prepare('SELECT samples, avg FROM readings_1m').all();
    expect(m).toHaveLength(1);
    expect(m[0].samples).toBe(3);
    expect(m[0].avg).toBeCloseTo(24.2, 5);
    // both gateways are remembered for the sensor, and the closer one is in use
    const sensor = devices.getSensorByMac('a4c1384167e1');
    const heard = devices.listSensorGateways(sensor.id);
    expect(heard.map((h) => h.topic).sort()).toEqual(['gw_1', 'gw_2']);
    expect(heard.find((h) => h.used).topic).toBe('gw_2');
  } finally {
    await pub.endAsync();
    await ingest.stop();
    await new Promise((r) => aedes.close(r));
    await new Promise((r) => server.close(r));
  }
});
