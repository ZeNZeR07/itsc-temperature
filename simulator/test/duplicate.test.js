import { test, expect } from 'vitest';
import net from 'node:net';
import mqtt from 'mqtt';
import { Aedes } from 'aedes';
import { startSimulator } from '../src/index.js';

test('--duplicate-gateway: a second gateway publishes the same measurements with a different RSSI, with its own LWT', async () => {
  const aedes = await Aedes.createBroker();
  const server = net.createServer(aedes.handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `mqtt://127.0.0.1:${server.address().port}`;
  const sub = await mqtt.connectAsync(url);
  await sub.subscribeAsync('tele/#');
  const got = { a: null, b: null, lwtB: null };
  const done = new Promise((resolve) => {
    sub.on('message', (topic, buf) => {
      const text = buf.toString();
      if (topic === 'tele/gw_a/SENSOR') got.a ??= JSON.parse(text);
      if (topic === 'tele/gw_b/SENSOR') got.b ??= JSON.parse(text);
      if (topic === 'tele/gw_b/LWT') got.lwtB ??= text;
      if (got.a && got.b && got.lwtB) resolve();
    });
  });
  const sim = await startSimulator({ url, gateway: 'gw_a', duplicateGateway: 'gw_b', scenario: 'normal', interval: 1 });
  try {
    await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000))]);
    expect(got.lwtB).toBe('Online');
    const key = 'MI_A4C1384167E1';
    expect(got.b[key].Temperature).toBe(got.a[key].Temperature);
    expect(got.b[key].mac).toBe(got.a[key].mac);
    expect(got.b[key].RSSI).not.toBe(got.a[key].RSSI);
    expect(got.b[key].RSSI).toBeGreaterThan(got.a[key].RSSI); // the second gateway is closer
  } finally {
    await sim.stop();
    await sub.endAsync();
    await new Promise((r) => aedes.close(r));
    await new Promise((r) => server.close(r));
  }
}, 10000);

test('duplicate gateway must differ from the first', async () => {
  await expect(startSimulator({ url: 'mqtt://127.0.0.1:1', gateway: 'g', duplicateGateway: 'g', interval: 1 })).rejects.toThrow(/duplicate/);
});
