import { test, expect } from 'vitest';
import net from 'node:net';
import mqtt from 'mqtt';
import { Aedes } from 'aedes';
import { parseSensorMessage, parseLwt } from '../../backend/src/modules/ingest/parseTasmota.js';
import { startSimulator } from '../src/index.js';

test('publishes retained LWT Online and parseable SENSOR messages', async () => {
  const aedes = await Aedes.createBroker();
  const server = net.createServer(aedes.handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `mqtt://127.0.0.1:${server.address().port}`;

  const sub = await mqtt.connectAsync(url);
  await sub.subscribeAsync('tele/sim_gw/#');
  const got = { lwt: null, sensor: null };
  const done = new Promise((resolve) => {
    sub.on('message', (topic, buf) => {
      const text = buf.toString();
      const lwt = parseLwt(topic, text);
      if (lwt) got.lwt ??= lwt;
      const s = parseSensorMessage(topic, text, Date.now());
      if (s) got.sensor ??= s;
      if (got.lwt && got.sensor) resolve();
    });
  });

  const sim = await startSimulator({ url, gateway: 'sim_gw', scenario: 'normal', interval: 1 });
  try {
    await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout waiting for messages')), 2000))]);
    expect(got.lwt).toEqual({ gateway: 'sim_gw', online: true });
    expect(got.sensor.readings).toHaveLength(3);
  } finally {
    await sim.stop();
    await sub.endAsync();
    await new Promise((r) => aedes.close(r));
    await new Promise((r) => server.close(r));
  }
}, 10000);

test('rejects unknown scenario', async () => {
  await expect(startSimulator({ url: 'mqtt://127.0.0.1:1', gateway: 'g', scenario: 'nope', interval: 1 })).rejects.toThrow(/scenario/);
});
