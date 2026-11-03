import { test, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { openDb, runMigrations } from '../src/core/db.js';
import { createEventBus } from '../src/core/eventBus.js';
import { createFakeClock } from '../src/core/clock.js';
import { startRuntime } from '../src/runtime.js';

test('runtime starts with mqtt disabled, persists readings and stops cleanly', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'itsc-rt-'));
  const db = openDb(':memory:');
  runMigrations(db);
  const bus = createEventBus();
  const clock = createFakeClock(Date.UTC(2026, 10, 3, 3, 0, 0));
  const config = { mqttEnabled: false, dataDir: dir, timezone: 'Asia/Bangkok' };
  const rt = await startRuntime({ db, config, logger: pino({ level: 'silent' }), bus, clock });
  expect(rt.services.ingest).toBeNull();

  const sensor = rt.services.devices.ensureSensor({ mac: 'a4c1384167e1', gatewayId: rt.services.devices.touchGateway('gw').id, label: 'S' });
  bus.emit('reading.corrected', { sensorId: sensor.id, ts: clock.now(), temp_raw: 24, temp: 24, humidity: 50, battery: 90, rssi: -60 });
  await rt.stop(); // stop flushes pending rows
  expect(db.prepare('SELECT COUNT(*) c FROM readings_raw').get().c).toBe(1);
  // no timers left: advancing the clock must not fire anything
  await clock.advance(10 * 60000);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
