import { test, expect } from 'vitest';
import net from 'node:net';
import mqtt from 'mqtt';
import { Aedes } from 'aedes';
import { parseStatus } from '../../shared/tasmota.js';
import { createTasmotaEmulator } from '../src/tasmota.js';
import { startSimulator } from '../src/index.js';

test('Status 0 answers like Tasmota (stat/<topic>/STATUS0) and parses with the same parser as the backend', () => {
  const t = createTasmotaEmulator({ topic: 'sim_gw', now: () => 1_000_000, startedAt: 0 });
  const [reply] = t.handle('Status', '0');
  expect(reply.suffix).toBe('STATUS0');
  const s = parseStatus(JSON.parse(reply.payload));
  expect(s).toMatchObject({ version: expect.stringContaining('tasmota32'), ip: expect.stringMatching(/^\d+\.\d+\.\d+\.\d+$/), ssid: 'SIM-WIFI', telePeriod: 60, uptimeS: 1000 });
});

test('TelePeriod changes the reported value (10..3600) and answers RESULT; out-of-range keeps the old value like Tasmota', () => {
  const t = createTasmotaEmulator({ topic: 'g', now: () => 0, startedAt: 0 });
  expect(t.handle('TelePeriod', '120')).toEqual([{ suffix: 'RESULT', payload: '{"TelePeriod":120}' }]);
  expect(JSON.parse(t.handle('Status', '0')[0].payload).StatusLOG.TelePeriod).toBe(120);
  expect(t.handle('TelePeriod', '5')[0].payload).toBe('{"TelePeriod":120}');
  expect(t.handle('TelePeriod', '')[0].payload).toBe('{"TelePeriod":120}');
});

test('Restart replies Restarting and asks the simulator to bounce the LWT; Upgrade/OtaUrl/Backlog/SSId/MqttPassword reply with RESULT', () => {
  const t = createTasmotaEmulator({ topic: 'g', now: () => 0, startedAt: 0 });
  const r = t.handle('Restart', '1');
  expect(r).toEqual([{ suffix: 'RESULT', payload: '{"Restart":"Restarting"}' }]);
  expect(t.restartRequested()).toBe(true);
  expect(t.restartRequested()).toBe(false);
  expect(t.handle('OtaUrl', 'http://x/y.bin')[0].payload).toBe('{"OtaUrl":"http://x/y.bin"}');
  expect(t.handle('Upgrade', '1')[0].payload).toContain('Upgrade');
  const bl = t.handle('Backlog', 'SSId2 Old; Password2 secret-pw; SSId1 New; Password1 other-pw');
  // like the real firmware: one RESULT per command, in order
  expect(bl.map((r) => r.suffix)).toEqual(['RESULT', 'RESULT', 'RESULT', 'RESULT']);
  expect(bl.map((r) => Object.keys(JSON.parse(r.payload))[0])).toEqual(['SSId2', 'Password2', 'SSId1', 'Password1']);
  expect(bl.map((r) => r.payload).join('')).not.toContain('secret-pw');
  expect(t.handle('Status', '0')[0].payload).toContain('"SSId":"New"'); // the new network is now SSID1
  expect(t.handle('MqttPassword', 'abcdef')[0].payload).toBe('{"MqttPassword":"****"}');
  expect(t.handle('Unknown', 'x')[0].payload).toBe('{"Command":"Unknown"}');
});

test('integration: answers cmnd/<gateway>/Status on stat/<gateway>/STATUS0 over MQTT', async () => {
  const aedes = await Aedes.createBroker();
  const server = net.createServer(aedes.handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `mqtt://127.0.0.1:${server.address().port}`;
  const client = await mqtt.connectAsync(url);
  await client.subscribeAsync('stat/sim_gw/#');
  const got = [];
  client.on('message', (t, b) => got.push([t, b.toString()]));
  const sim = await startSimulator({ url, gateway: 'sim_gw', scenario: 'normal', interval: 5 });
  try {
    await client.publishAsync('cmnd/sim_gw/Status', '0');
    await client.publishAsync('cmnd/sim_gw/TelePeriod', '30');
    await new Promise((resolve, reject) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (got.length >= 2) { clearInterval(iv); resolve(); }
        else if (Date.now() - t0 > 3000) { clearInterval(iv); reject(new Error(`got ${JSON.stringify(got)}`)); }
      }, 20);
    });
    expect(got.map((g) => g[0])).toEqual(['stat/sim_gw/STATUS0', 'stat/sim_gw/RESULT']);
    expect(got[1][1]).toBe('{"TelePeriod":30}');
  } finally {
    await sim.stop();
    await client.endAsync();
    await new Promise((r) => aedes.close(r));
    await new Promise((r) => server.close(r));
  }
}, 10000);
