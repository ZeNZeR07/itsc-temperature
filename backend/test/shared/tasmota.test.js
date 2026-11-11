import { test, expect } from 'vitest';
import {
  TELE_PERIOD, validateWifiValue, backlogLines, buildSetupLines, buildWifiChange, buildMqttCredentialChange,
  parseStatus, parseTasmotaUptime, validateTelePeriod, validateMqttHost,
} from '../../../shared/tasmota.js';

const wifi = { ssid1: 'ITSC-IoT', password1: 'iot-pass-1234' };
const mqtt = { host: '10.1.2.3', port: 1883, user: 'esp32_lab1', password: 'Abc_123-xyzAbc_123-xyz', topic: 'esp32_lab1' };

test('backlogLines joins commands with ; behind one Backlog and splits long lists (max 30 commands, short lines)', () => {
  expect(backlogLines([['SSId1', 'a'], ['Password1', 'b']])).toEqual(['Backlog SSId1 a; Password1 b']);
  const many = Array.from({ length: 70 }, (_, i) => [`Cmd${i}`, 'x']);
  const lines = backlogLines(many);
  expect(lines.length).toBeGreaterThan(1);
  for (const l of lines) {
    expect(l.startsWith('Backlog ')).toBe(true);
    expect(l.split(';').length).toBeLessThanOrEqual(30);
    expect(l.length).toBeLessThanOrEqual(300);
  }
  expect(lines.join(';').match(/Cmd\d+/g)).toHaveLength(70);
});

test('buildSetupLines: WiFi (SSID1 [+ SSID2]), MQTT, TelePeriod 60 and BLE on - only commands that exist in the Tasmota docs', () => {
  const text = buildSetupLines({ wifi, mqtt, friendlyName: 'ห้องแล็บ' }).join('\n');
  expect(text).toContain('SSId1 ITSC-IoT');
  expect(text).toContain('Password1 iot-pass-1234');
  expect(text).not.toContain('SSId2');
  expect(text).toContain('Topic esp32_lab1');
  expect(text).toContain('MqttHost 10.1.2.3');
  expect(text).toContain('MqttPort 1883');
  expect(text).toContain('MqttUser esp32_lab1');
  expect(text).toContain('MqttPassword Abc_123-xyzAbc_123-xyz');
  expect(text).toContain('TelePeriod 60');
  expect(text).toContain('SetOption115 1');
  const names = new Set(text.match(/(?:Backlog |; )([A-Za-z0-9]+)/g).map((m) => m.replace(/^(Backlog |; )/, '')));
  const known = ['SSId1', 'Password1', 'SSId2', 'Password2', 'Topic', 'FriendlyName1', 'MqttHost', 'MqttPort', 'MqttUser', 'MqttPassword', 'TelePeriod', 'SetOption115'];
  for (const n of names) expect(known).toContain(n);
});

test('buildSetupLines adds the fallback network as SSID2 and puts WiFi before MQTT', () => {
  const lines = buildSetupLines({ wifi: { ...wifi, ssid2: 'Backup', password2: 'backup-pass-99' }, mqtt });
  const text = lines.join('\n');
  expect(text).toContain('SSId2 Backup');
  expect(text).toContain('Password2 backup-pass-99');
  expect(text.indexOf('SSId1')).toBeLessThan(text.indexOf('MqttHost'));
});

test('values that would break a Backlog line (; or newline) or a WiFi rule are refused with a code', () => {
  expect(validateWifiValue('ssid', 'ITSC-IoT')).toBeNull();
  expect(validateWifiValue('ssid', '')).toBe('ssid_required');
  expect(validateWifiValue('ssid', 'a'.repeat(33))).toBe('ssid_too_long');
  expect(validateWifiValue('ssid', 'a;b')).toBe('value_forbidden_char');
  expect(validateWifiValue('ssid', 'a\nb')).toBe('value_forbidden_char');
  expect(validateWifiValue('password', 'short')).toBe('password_too_short');
  expect(validateWifiValue('password', 'x'.repeat(65))).toBe('password_too_long');
  expect(validateWifiValue('password', 'abc;defgh')).toBe('value_forbidden_char');
  expect(() => buildSetupLines({ wifi: { ssid1: 'a;b', password1: 'iot-pass-1234' }, mqtt })).toThrow('value_forbidden_char');
  expect(() => buildSetupLines({ wifi, mqtt: { ...mqtt, host: 'x.local' } })).toThrow('mqtt_host_local');
  expect(() => buildSetupLines({ wifi, mqtt: { ...mqtt, password: 'abc' } })).toThrow('mqtt_password_short');
  expect(() => buildSetupLines({ wifi, mqtt: { ...mqtt, port: 1 } })).toThrow('mqtt_port_invalid');
});

test('TelePeriod is 10..3600 seconds (docs); 0 (off) and out-of-range values are refused', () => {
  expect(TELE_PERIOD).toEqual({ min: 10, max: 3600, default: 60 });
  expect(validateTelePeriod(60)).toBe(true);
  expect(validateTelePeriod(10)).toBe(true);
  expect(validateTelePeriod(3600)).toBe(true);
  for (const bad of [0, 9, 3601, 1.5, '60', NaN, null]) expect(validateTelePeriod(bad)).toBe(false);
});

test('buildWifiChange keeps the old network as SSID2 first, the new one becomes SSID1', () => {
  const lines = buildWifiChange({ ssid: 'New', password: 'new-pass-1234', keepOld: { ssid: 'Old', password: 'old-pass-1234' } });
  expect(lines).toEqual(['SSId2 Old; Password2 old-pass-1234; SSId1 New; Password1 new-pass-1234']);
  expect(buildWifiChange({ ssid: 'New', password: 'new-pass-1234', keepOld: null })).toEqual(['SSId1 New; Password1 new-pass-1234']);
});

test('buildMqttCredentialChange sends only the password (the user name is the Topic and does not change)', () => {
  expect(buildMqttCredentialChange({ password: 'Abc_123-xyzAbc_123-xyz' })).toBe('MqttPassword Abc_123-xyzAbc_123-xyz');
  expect(() => buildMqttCredentialChange({ password: 'ab;cdefg' })).toThrow('value_forbidden_char');
});

test('parseTasmotaUptime reads "0T01:02:03" and "1 02:33:26"', () => {
  expect(parseTasmotaUptime('0T01:02:03')).toBe(3723);
  expect(parseTasmotaUptime('2T00:00:10')).toBe(2 * 86400 + 10);
  expect(parseTasmotaUptime('1 02:33:26')).toBe(86400 + 2 * 3600 + 33 * 60 + 26);
  expect(parseTasmotaUptime('nonsense')).toBeNull();
  expect(parseTasmotaUptime(undefined)).toBeNull();
});

test('parseStatus reads a Status 0 reply (and tolerates missing parts)', () => {
  const s = parseStatus({
    Status: { Topic: 'esp32_lab1', FriendlyName: ['Lab'] },
    StatusFWR: { Version: '16.0.0(tasmota32-bluetooth)' },
    StatusLOG: { TelePeriod: 60 },
    StatusNET: { Hostname: 'esp32-lab1', IPAddress: '10.9.8.7' },
    StatusMQT: { MqttHost: '10.1.2.3', MqttPort: 1883 },
    StatusSTS: { UptimeSec: 3723, Uptime: '0T01:02:03', Wifi: { SSId: 'ITSC-IoT', RSSI: 74, Signal: -63 } },
  });
  expect(s).toEqual({
    version: '16.0.0(tasmota32-bluetooth)', ip: '10.9.8.7', hostname: 'esp32-lab1', ssid: 'ITSC-IoT', rssiPct: 74, signalDbm: -63,
    uptimeS: 3723, mqttHost: '10.1.2.3', mqttPort: 1883, telePeriod: 60,
  });
  expect(parseStatus({ StatusFWR: { Version: '14.0.0' } })).toMatchObject({ version: '14.0.0', ip: null, ssid: null, uptimeS: null });
  expect(parseStatus('garbage')).toBeNull();
  expect(parseStatus({ StatusSTS: { Uptime: '0T00:01:00' } }).uptimeS).toBe(60);
});

test('validateMqttHost: refuses an empty host, .local, forbidden characters and any loopback address (a board cannot reach localhost)', () => {
  for (const ok of ['192.168.137.1', '10.42.0.217', 'broker.itsc.example', 'srv-1', '172.16.0.5']) expect(validateMqttHost(ok), ok).toBeNull();
  expect(validateMqttHost('')).toBe('mqtt_host_required');
  expect(validateMqttHost('   ')).toBe('mqtt_host_required');
  expect(validateMqttHost('srv.local')).toBe('mqtt_host_local');
  expect(validateMqttHost('a;b')).toBe('value_forbidden_char');
  expect(validateMqttHost('a b')).toBe('value_forbidden_char');
  for (const bad of ['localhost', 'LOCALHOST', ' localhost ', 'foo.localhost', 'localhost.', '127.0.0.1', '127.1.2.3', '::1', '[::1]', '0.0.0.0', '0:0:0:0:0:0:0:1']) {
    expect(validateMqttHost(bad), bad).toBe('mqtt_host_loopback');
  }
  expect(validateMqttHost('1270.0.0.1')).toBeNull(); // not a 127.x address
});

test('buildSetupLines refuses a loopback broker host', () => {
  expect(() => buildSetupLines({ wifi, mqtt: { ...mqtt, host: 'localhost' } })).toThrow('mqtt_host_loopback');
  expect(() => buildSetupLines({ wifi, mqtt: { ...mqtt, host: '127.0.0.1' } })).toThrow('mqtt_host_loopback');
});
