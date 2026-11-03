import { test, expect } from 'vitest';
import fs from 'node:fs';
import { parseSensorMessage, parseLwt, TEMP_MIN_VALID, TEMP_MAX_VALID } from '../../../src/modules/ingest/parseTasmota.js';

const fixture = fs.readFileSync(new URL('../../fixtures/tasmota-sensor.json', import.meta.url), 'utf8');
const T = 'tele/gw1/SENSOR';
const msg = (obj) => JSON.stringify(obj);

test('parses fixture into two readings', () => {
  const r = parseSensorMessage('tele/tasmota_DC93AC/SENSOR', fixture, 1000);
  expect(r.gateway).toBe('tasmota_DC93AC');
  expect(r.readings).toHaveLength(2);
  expect(r.rejected).toEqual([]);
  expect(r.readings[0]).toEqual({ mac: 'a4c1384167e1', gateway: 'tasmota_DC93AC', ts: 1000, temp_raw: 24.7,
    humidity: 55.1, battery: 88, rssi: -71, label: 'MI_A4C1384167E1' });
  expect(r.readings[1].mac).toBe('a4c138ea7953');
});

test('normalizes MAC with colons/uppercase', () => {
  const r = parseSensorMessage(T, msg({ X: { mac: 'A4:C1:38:41:67:E1', Temperature: 20 } }), 1);
  expect(r.readings[0].mac).toBe('a4c1384167e1');
});

test('falls back to MAC from key when mac field missing', () => {
  const r = parseSensorMessage(T, msg({ MI_A4C1384167E1: { Temperature: 20 } }), 1);
  expect(r.readings[0].mac).toBe('a4c1384167e1');
  expect(r.readings[0]).toMatchObject({ humidity: null, battery: null, rssi: null });
});

test('rejects non-numeric and out-of-range temps', () => {
  const r = parseSensorMessage(T, msg({
    A: { mac: 'a4c1384167e1', Temperature: 'abc' },
    B: { mac: 'a4c1384167e2', Temperature: 75 },
    C: { mac: 'a4c1384167e3', Temperature: -10 },
    D: { mac: 'a4c1384167e4', Temperature: 60 },
    E: { mac: 'a4c1384167e5', Temperature: -10.1 },
  }), 1);
  expect(TEMP_MIN_VALID).toBe(-10);
  expect(TEMP_MAX_VALID).toBe(60);
  expect(r.readings.map((x) => x.mac)).toEqual(['a4c1384167e3', 'a4c1384167e4']);
  expect(r.rejected).toEqual([
    { key: 'A', reason: 'not_number' },
    { key: 'B', reason: 'out_of_range' },
    { key: 'E', reason: 'out_of_range' },
  ]);
});

test('skips non-object keys like Time and TempUnit', () => {
  const r = parseSensorMessage(T, msg({ Time: 'x', TempUnit: 'C', Other: { Foo: 1 } }), 1);
  expect(r.readings).toEqual([]);
  expect(r.rejected).toEqual([]);
});

test('keeps Thai label intact and truncates to 64 chars', () => {
  const r = parseSensorMessage(T, msg({ 'เซนเซอร์โต๊ะกลาง': { mac: 'a4c1384167e1', Temperature: 22 } }), 1);
  expect(r.readings[0].label).toBe('เซนเซอร์โต๊ะกลาง');
  const long = 'ก'.repeat(100);
  const r2 = parseSensorMessage(T, msg({ [long]: { mac: 'a4c1384167e1', Temperature: 22 } }), 1);
  expect(r2.readings[0].label).toHaveLength(64);
});

test('entry without derivable MAC is rejected with reason no_mac, not thrown', () => {
  const r = parseSensorMessage(T, msg({ Weird: { Temperature: 22 } }), 1);
  expect(r.readings).toEqual([]);
  expect(r.rejected).toEqual([{ key: 'Weird', reason: 'no_mac' }]);
});

test('returns null for wrong topic or invalid JSON', () => {
  expect(parseSensorMessage('tele/gw1/STATE', fixture, 1)).toBeNull();
  expect(parseSensorMessage('stat/gw1/SENSOR', fixture, 1)).toBeNull();
  expect(parseSensorMessage('tele/a/b/SENSOR', fixture, 1)).toBeNull();
  expect(parseSensorMessage(T, '{not json', 1)).toBeNull();
  expect(parseSensorMessage(T, '[1,2]', 1)).toBeNull();
  expect(parseSensorMessage(T, 'null', 1)).toBeNull();
});

test('parseLwt', () => {
  expect(parseLwt('tele/gw1/LWT', 'Online')).toEqual({ gateway: 'gw1', online: true });
  expect(parseLwt('tele/gw1/LWT', 'Offline')).toEqual({ gateway: 'gw1', online: false });
  expect(parseLwt('tele/gw1/LWT', 'weird')).toBeNull();
  expect(parseLwt('tele/gw1/SENSOR', 'Online')).toBeNull();
});
