import { test, expect, describe, beforeEach, afterEach } from 'vitest';
import net from 'node:net';
import http from 'node:http';
import mqtt from 'mqtt';
import { Aedes } from 'aedes';
import { startSimulator } from '../src/index.js';

const GW = 'ctl_gw';
const MAC1 = 'MI_02514D000001';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let aedes, server, url, sub, msgs, sim, base;

async function until(fn, ms = 3000) {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition');
    await sleep(15);
  }
}

async function boot(simOptions = {}) {
  aedes = await Aedes.createBroker();
  server = net.createServer(aedes.handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `mqtt://127.0.0.1:${server.address().port}`;
  sub = await mqtt.connectAsync(url);
  await sub.subscribeAsync(`tele/${GW}/#`);
  msgs = [];
  sub.on('message', (topic, buf) => msgs.push({ topic, text: buf.toString() }));
  sim = await startSimulator({ url, gateway: GW, scenario: 'normal', interval: 60, controlPort: 0, ...simOptions });
  base = `http://127.0.0.1:${sim.controlPort}`;
  await until(() => sensors().length >= 1); // the first publish at start
}

const sensors = () => msgs.filter((m) => m.topic === `tele/${GW}/SENSOR`).map((m) => JSON.parse(m.text));
const lwts = () => msgs.filter((m) => m.topic === `tele/${GW}/LWT`).map((m) => m.text);

async function api(path, method = 'GET', body) {
  const res = await fetch(base + path, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
}

// asks the simulator for one more SENSOR message and returns it
async function publishNow() {
  const n = sensors().length;
  const r = await api('/api/gateway/publish-now', 'POST', {});
  expect(r.status).toBe(200);
  await until(() => sensors().length > n);
  return sensors().at(-1);
}

afterEach(async () => {
  await sim?.stop();
  await sub?.endAsync();
  await new Promise((r) => aedes.close(r));
  await new Promise((r) => server.close(r));
  sim = sub = undefined;
});

describe('control API', () => {
  beforeEach(async () => { await boot(); });

  test('MANUAL temp 30.0 shows up in the next SENSOR payload; the others stay AUTO', async () => {
    const r = await api('/api/sensors/02:51:4d:00:00:01', 'PATCH', { mode: 'manual', manual: { temp: 30.0 } });
    expect(r.status).toBe(200);
    expect(r.json.sensors[0]).toMatchObject({ mode: 'manual' });
    const payload = await publishNow();
    expect(payload[MAC1].Temperature).toBe(30);
    expect(payload[MAC1].mac).toBe('02514d000001');
    expect(Object.keys(payload).filter((k) => k.startsWith('MI_'))).toHaveLength(3);
    // another sensor is still generated automatically (a sine wave around 24)
    expect(Math.abs(payload.MI_02514D000002.Temperature - 24)).toBeLessThanOrEqual(1.01);
  });

  test('AUTO -> MANUAL pre-fills the fields with the last auto values; GET shows the values actually sent', async () => {
    const first = sensors()[0];
    const state0 = (await api('/api/state')).json;
    expect(state0.sensors[0].last.temp).toBe(first[MAC1].Temperature);
    const r = await api('/api/sensors/02514d000001', 'PATCH', { mode: 'manual' });
    expect(r.json.sensors[0].manual).toMatchObject({ temp: first[MAC1].Temperature, humidity: first[MAC1].Humidity, battery: first[MAC1].Battery, rssi: first[MAC1].RSSI });
    await api('/api/sensors/02514d000001', 'PATCH', { manual: { battery: 15, rssi: -90, humidity: 40 } });
    const p = await publishNow();
    expect(p[MAC1]).toMatchObject({ Battery: 15, RSSI: -90, Humidity: 40, Temperature: first[MAC1].Temperature });
    const state = (await api('/api/state')).json;
    expect(state.sensors[0].last).toMatchObject({ temp: first[MAC1].Temperature, battery: 15, rssi: -90, humidity: 40 });
    expect(state.meta.lastPublishAt).toEqual(expect.any(Number));
  });

  test('sensor "ส่งข้อมูล" off -> missing from the payload; back on -> returns', async () => {
    await api('/api/sensors/02514d000002', 'PATCH', { send: false });
    const p = await publishNow();
    expect(p.MI_02514D000002).toBeUndefined();
    expect(p[MAC1]).toBeDefined();
    expect(p.MI_02514D000003).toBeDefined();
    expect((await api('/api/state')).json.sensors[1].last).toBeNull();
    await api('/api/sensors/02514d000002', 'PATCH', { send: true });
    expect((await publishNow()).MI_02514D000002).toBeDefined();
  });

  test('presets switch to MANUAL with the preset value', async () => {
    const r = await api('/api/sensors/02514d000003/preset', 'POST', { preset: 'hot' });
    expect(r.json.sensors[2]).toMatchObject({ mode: 'manual' });
    expect((await publishNow()).MI_02514D000003.Temperature).toBe(30);
    await api('/api/sensors/02514d000003/preset', 'POST', { preset: 'weakSignal' });
    expect((await publishNow()).MI_02514D000003).toMatchObject({ Temperature: 30, RSSI: -90 });
  });

  test('gateway offline -> LWT Offline and no SENSOR; online -> LWT Online again', async () => {
    expect(lwts()).toEqual(['Online']);
    const r = await api('/api/gateway', 'PATCH', { online: false });
    expect(r.json.gateway.online).toBe(false);
    await until(() => lwts().at(-1) === 'Offline');
    const n = sensors().length;
    const now = await api('/api/gateway/publish-now', 'POST', {});
    expect(now.status).toBe(409);
    expect(now.json.error).toMatch(/ปิดอยู่/);
    await sleep(150);
    expect(sensors()).toHaveLength(n);
    await api('/api/gateway', 'PATCH', { online: true });
    await until(() => lwts().at(-1) === 'Online');
    await publishNow();
    expect(sensors().length).toBe(n + 1);
  });

  test('auto scenario applies live to AUTO sensors only', async () => {
    await api('/api/sensors/02514d000001', 'PATCH', { mode: 'manual', manual: { battery: 77 } });
    await api('/api/gateway', 'PATCH', { scenario: 'low_battery' });
    const p = await publishNow();
    expect(p[MAC1].Battery).toBe(77); // MANUAL wins over the scenario
    await api('/api/sensors/02514d000001', 'PATCH', { mode: 'auto' });
    expect((await publishNow())[MAC1].Battery).toBe(15);
  });

  test('add a sim sensor, then remove it', async () => {
    const added = await api('/api/sensors', 'POST', { mac: '02:51:4d:aa:bb:cc' });
    expect(added.status).toBe(200);
    expect(added.json.sensors.at(-1)).toMatchObject({ mac: '02:51:4d:aa:bb:cc', label: 'MI_02514DAABBCC', mode: 'auto', send: true });
    expect((await publishNow()).MI_02514DAABBCC.mac).toBe('02514daabbcc');
    const removed = await api('/api/sensors/02:51:4d:aa:bb:cc', 'DELETE');
    expect(removed.status).toBe(200);
    expect((await publishNow()).MI_02514DAABBCC).toBeUndefined();
  });

  test('refuses real a4:c1:38 MACs with a clear message', async () => {
    for (const mac of ['a4c138ea7953', 'a4:c1:38:bf:e1:54', 'A4C1384167E1', 'a4:c1:38:74:6c:f9']) {
      const r = await api('/api/sensors', 'POST', { mac });
      expect(r.status).toBe(400);
      expect(r.json.error).toMatch(/อุปกรณ์จริง/);
    }
    expect((await api('/api/state')).json.sensors).toHaveLength(3);
  });

  test('bad input -> 400 with a Thai error, state unchanged', async () => {
    const r = await api('/api/sensors/02514d000001', 'PATCH', { manual: { temp: 99 } });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/อุณหภูมิ/);
    expect((await api('/api/gateway', 'PATCH', { intervalSec: 1 })).status).toBe(400);
    expect((await api('/api/sensors/02514dffffff', 'PATCH', { send: false })).status).toBe(404);
    expect((await api('/api/nope')).status).toBe(404);
    const bad = await fetch(`${base}/api/gateway`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{oops' });
    expect(bad.status).toBe(400);
    expect((await api('/api/state')).json.sensors[0].mode).toBe('auto');
  });

  test('a scenario that hides a sensor is reported as hiddenBy (not just "not sent")', async () => {
    await api('/api/gateway', 'PATCH', { scenario: 'sensor_offline' });
    let p;
    for (let i = 0; i < 4; i++) p = await publishNow(); // simulated time passes minute 2 -> sensor #2 disappears
    expect(p.MI_02514D000002).toBeUndefined();
    const st = (await api('/api/state')).json;
    expect(st.sensors[1]).toMatchObject({ send: true, mode: 'auto', last: null, hiddenBy: 'sensor_offline' });
    expect(st.sensors[0].hiddenBy).toBeNull();
    // a sensor switched off by hand is not "hidden by the scenario"
    await api('/api/sensors/02514d000001', 'PATCH', { send: false });
    await publishNow();
    expect((await api('/api/state')).json.sensors[0].hiddenBy).toBeNull();
  });

  test('reset puts everything back to the start state (and the gateway back online)', async () => {
    await api('/api/gateway', 'PATCH', { online: false, scenario: 'ac_fault' });
    await api('/api/sensors/02514d000001', 'PATCH', { mode: 'manual', send: false });
    await api('/api/sensors', 'POST', { mac: '02514daabbcc' });
    await until(() => lwts().at(-1) === 'Offline');
    const r = await api('/api/reset', 'POST', {});
    expect(r.json.gateway).toMatchObject({ online: true, scenario: 'normal', intervalSec: 60 });
    expect(r.json.sensors).toHaveLength(3);
    expect(r.json.sensors.every((s) => s.mode === 'auto' && s.send)).toBe(true);
    await until(() => lwts().at(-1) === 'Online');
  });

  test('header info: broker URL, gateway topic, connected, last publish', async () => {
    const { meta } = (await api('/api/state')).json;
    expect(meta).toMatchObject({ brokerUrl: url, sensorTopic: `tele/${GW}/SENSOR`, connected: true });
    expect(meta.lastPublishAt).toEqual(expect.any(Number));
  });
});

describe('control server safety', () => {
  beforeEach(async () => { await boot(); });

  test('listens on 127.0.0.1 only', () => {
    // 127.0.0.1 answers (the tests above); the control server must not accept connections on another interface address
    const addr = sim.controlAddress;
    expect(addr).toMatchObject({ address: '127.0.0.1' });
  });

  test('serves the page and its assets', async () => {
    const page = await api('/');
    expect(page.status).toBe(200);
    expect(page.text).toContain('<html');
    expect(page.text).toContain('ตัวจำลอง');
    expect((await api('/app.js')).status).toBe(200);
    expect((await api('/addField.js')).status).toBe(200);
    expect((await api('/style.css')).status).toBe(200);
    expect((await api('/../package.json')).status).toBe(404);
  });

  test('a foreign Host header (DNS rebinding) is refused', async () => {
    const status = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: sim.controlPort, path: '/api/state', headers: { host: 'evil.example.com' } }, (res) => { res.resume(); resolve(res.statusCode); });
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(403);
  });

  test('a changing request must be JSON (a cross-site form post is refused) and from our own origin', async () => {
    const form = await fetch(`${base}/api/reset`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' });
    expect(form.status).toBe(415);
    const cross = await fetch(`${base}/api/reset`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://evil.example.com' }, body: '{}' });
    expect(cross.status).toBe(403);
    const same = await fetch(`${base}/api/reset`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: '{}' });
    expect(same.status).toBe(200);
  });
});

describe('control server odd requests (no 500)', () => {
  beforeEach(async () => { await boot(); });

  const raw = (path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: sim.controlPort, path, method, headers: { host: `127.0.0.1:${sim.controlPort}`, ...headers } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject);
    req.end(method === 'GET' || method === 'DELETE' ? undefined : '{}');
  });

  test('"Origin: null" (sandboxed iframe / file://) or an unparsable Origin -> 403, not 500', async () => {
    for (const origin of ['null', 'not a url']) {
      const r = await raw('/api/reset', { origin, 'content-type': 'application/json' }, 'POST');
      expect(r.status).toBe(403);
      expect(JSON.parse(r.text).error).toMatch(/ข้ามเว็บไซต์/);
    }
  });

  test('a malformed %-escape in the sensor MAC -> 404 with the normal Thai message, not 500', async () => {
    for (const method of ['PATCH', 'DELETE']) {
      const r = await raw('/api/sensors/%E0%A4', { 'content-type': 'application/json' }, method);
      expect(r.status).toBe(404);
      expect(JSON.parse(r.text).error).toBe('ไม่พบเซนเซอร์นี้ในตัวจำลอง');
    }
    const p = await raw('/api/sensors/%E0%A4/preset', { 'content-type': 'application/json' }, 'POST');
    expect(p.status).toBe(404);
  });
});

test('without controlPort nothing is opened and the CLI behaviour is unchanged', async () => {
  await boot({ controlPort: undefined });
  expect(sim.controlPort).toBeUndefined();
  expect(sensors()[0]).toHaveProperty(MAC1);
  expect(Object.keys(sensors()[0]).filter((k) => k.startsWith('MI_'))).toHaveLength(3);
});
