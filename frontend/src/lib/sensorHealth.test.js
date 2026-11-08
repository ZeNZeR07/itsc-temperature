import { test, expect } from 'vitest';
import { RSSI_GOOD, RSSI_FAIR, LOW_BATTERY_PCT, signalInfo, batteryInfo } from './sensorHealth.js';

test('thresholds live in one place: >= -70 good, -70..-80 fair, < -80 weak', () => {
  expect(RSSI_GOOD).toBe(-70);
  expect(RSSI_FAIR).toBe(-80);
  expect(LOW_BATTERY_PCT).toBe(20);
});

test('signalInfo labels the level and keeps the raw dBm value', () => {
  expect(signalInfo(-65)).toMatchObject({ level: 'good', label: 'ดี', text: 'ดี (-65 dBm)', tone: 'ok' });
  expect(signalInfo(-75)).toMatchObject({ level: 'fair', label: 'พอใช้', text: 'พอใช้ (-75 dBm)', tone: 'warning' });
  expect(signalInfo(-85)).toMatchObject({ level: 'weak', label: 'อ่อน', text: 'อ่อน (-85 dBm)', tone: 'danger' });
});

test('signalInfo boundaries: -70 is good, -80 is fair, -81 is weak', () => {
  expect(signalInfo(-70).level).toBe('good');
  expect(signalInfo(-71).level).toBe('fair');
  expect(signalInfo(-80).level).toBe('fair');
  expect(signalInfo(-81).level).toBe('weak');
  expect(signalInfo(0).level).toBe('good');
});

test('signalInfo returns null when there is no RSSI', () => {
  expect(signalInfo(null)).toBeNull();
  expect(signalInfo(undefined)).toBeNull();
  expect(signalInfo(Number.NaN)).toBeNull();
});

test('batteryInfo flags < 20 % as low', () => {
  expect(batteryInfo(19)).toMatchObject({ low: true, text: '19%', warning: 'แบตต่ำ' });
  expect(batteryInfo(20)).toMatchObject({ low: false, text: '20%' });
  expect(batteryInfo(85)).toMatchObject({ low: false, text: '85%' });
  expect(batteryInfo(null)).toBeNull();
});
