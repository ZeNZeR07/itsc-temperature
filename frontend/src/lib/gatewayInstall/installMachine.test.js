import { test, expect } from 'vitest';
import { runUsbSetup, InstallError } from './installMachine.js';
import { createFakeTasmotaPort } from './fakePort.js';

const wifi = { ssid1: 'ITSC-IoT', password1: 'iot-pass-1234' };
const mqtt = { host: '10.1.2.3', port: 1883, user: 'esp32_lab1', password: 'Abc_123-xyzAbc_123-xyz', topic: 'esp32_lab1' };
const fast = { aliveMs: 800, settleMs: 5, resultMs: 500, wifiMs: 600, wifiGraceMs: 80, mqttMs: 600, mqttGraceMs: 80, pollMs: 15 };

async function run(opts = {}, portOpts = {}) {
  const port = createFakeTasmotaPort({ bootMs: 5, ...portOpts });
  const steps = [];
  const p = runUsbSetup({ port, wifi, mqtt, friendlyName: 'ห้องแล็บ', onStep: (s) => steps.push(`${s.id}:${s.status}`), timeouts: fast, ...opts });
  return { port, steps, p };
}

test('happy path: sends the settings, the board joins WiFi and MQTT -> ok with its IP; steps run in order', async () => {
  const { port, steps, p } = await run();
  const r = await p;
  expect(r.ip).toBe('192.168.50.77');
  expect(steps).toEqual([
    'open:running', 'open:done', 'alive:running', 'alive:done', 'settings:running', 'settings:done', 'restart:running', 'restart:done',
    'wifi:running', 'wifi:done', 'mqtt:running', 'mqtt:done',
  ]);
  expect(port.config).toMatchObject({
    SSId1: 'ITSC-IoT', Password1: 'iot-pass-1234', Topic: 'esp32_lab1', MqttHost: '10.1.2.3', MqttPort: '1883',
    MqttUser: 'esp32_lab1', MqttPassword: 'Abc_123-xyzAbc_123-xyz', TelePeriod: '60', SetOption115: '1',
  });
  expect(port.written.filter((l) => l !== 'Status 5').at(-1)).toBe('Restart 1'); // SetOption115 needs a restart
  expect(port.closed).toBe(true); // the serial port is released again
});

test('the fallback WiFi goes to SSID2', async () => {
  const { port, p } = await run({ wifi: { ...wifi, ssid2: 'Backup', password2: 'backup-pass-99' } });
  await p;
  expect(port.config).toMatchObject({ SSId2: 'Backup', Password2: 'backup-pass-99' });
});

test('port already used by another program -> port_busy', async () => {
  const { p } = await run({}, { busy: true });
  await expect(p).rejects.toMatchObject({ name: 'InstallError', code: 'port_busy' });
});

test('a board that never answers (wrong port, not Tasmota) -> no_response, and the port is closed', async () => {
  const { port, steps, p } = await run({}, { silent: true });
  await expect(p).rejects.toMatchObject({ code: 'no_response' });
  expect(steps.at(-1)).toBe('alive:error');
  expect(port.closed).toBe(true);
});

test('wrong WiFi password is recognised from the Tasmota log', async () => {
  const { p } = await run({}, { wifi: 'bad_password' });
  const err = await p.catch((e) => e);
  expect(err).toBeInstanceOf(InstallError);
  expect(err.code).toBe('wifi_bad_password');
  expect(err.detail).toContain('incorrect password'); // the log line is kept for the "technical detail" box
});

test('WiFi name not found / not reachable', async () => {
  const { p } = await run({}, { wifi: 'not_found' });
  await expect(p).rejects.toMatchObject({ code: 'wifi_not_found' });
});

test('MQTT refused (rc 4 / rc 5) -> bad credentials; unreachable server -> mqtt_unreachable with host:port', async () => {
  await expect((await run({}, { mqtt: 'rc4' })).p).rejects.toMatchObject({ code: 'mqtt_bad_credentials' });
  await expect((await run({}, { mqtt: 'rc5' })).p).rejects.toMatchObject({ code: 'mqtt_bad_credentials' });
  const err = await (await run({}, { mqtt: 'unreachable' })).p.catch((e) => e);
  expect(err.code).toBe('mqtt_unreachable');
  expect(err.detail).toContain('10.1.2.3:1883');
});

test('invalid input is refused before the port is even opened (; in a password, .local host)', async () => {
  const port = createFakeTasmotaPort();
  await expect(runUsbSetup({ port, wifi: { ssid1: 'a', password1: 'abc;defghi' }, mqtt, timeouts: fast })).rejects.toMatchObject({ code: 'value_forbidden_char' });
  await expect(runUsbSetup({ port, wifi, mqtt: { ...mqtt, host: 'srv.local' }, timeouts: fast })).rejects.toMatchObject({ code: 'mqtt_host_local' });
  expect(port.openCount).toBe(0);
});

test('the WiFi password is never part of the error detail', async () => {
  const err = await (await run({}, { wifi: 'bad_password' })).p.catch((e) => e);
  expect(JSON.stringify([err.message, err.detail])).not.toContain('iot-pass-1234');
});
