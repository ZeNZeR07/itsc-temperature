import { test, expect } from 'vitest';
import net from 'node:net';
import mqtt from 'mqtt';
import { Aedes } from 'aedes';
import { startSimulator } from '../src/index.js';

// t21-flap-protection: --flap-ms makes the gateway drop and come back (LWT Offline / Online) every N ms, like a bad connection.
test('--flap-ms: the gateway publishes alternating LWT Offline / Online until stopped', async () => {
  const aedes = await Aedes.createBroker();
  const server = net.createServer(aedes.handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `mqtt://127.0.0.1:${server.address().port}`;
  const sub = await mqtt.connectAsync(url);
  await sub.subscribeAsync('tele/flappy/LWT');
  const seen = [];
  sub.on('message', (_t, buf) => seen.push(buf.toString()));
  const sim = await startSimulator({ url, gateway: 'flappy', scenario: 'normal', interval: 60, flapMs: 60 });
  try {
    await new Promise((r) => setTimeout(r, 700));
    const changes = seen.slice(1); // 1st = the initial Online
    expect(changes.length).toBeGreaterThanOrEqual(6);
    expect(changes.slice(0, 6)).toEqual(['Offline', 'Online', 'Offline', 'Online', 'Offline', 'Online']);
  } finally {
    await sim.stop();
    await sub.endAsync();
    await new Promise((r) => aedes.close(r));
    await new Promise((r) => server.close(r));
  }
  const afterStop = seen.length;
  await new Promise((r) => setTimeout(r, 200));
  expect(seen.length).toBe(afterStop); // no more flapping after stop()
}, 10000);

test('flapMs must be a positive number', async () => {
  await expect(startSimulator({ url: 'mqtt://127.0.0.1:1', gateway: 'g', interval: 1, flapMs: -5 })).rejects.toThrow(/flap/);
});
