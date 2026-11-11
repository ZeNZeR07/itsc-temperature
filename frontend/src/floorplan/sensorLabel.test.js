import { test, expect } from 'vitest';
import { sensorValueText, sensorFill, SENSOR_GREY } from './sensorLabel.js';

test('pin text: temperature, ออฟไลน์, ปิดใช้, and ยังไม่เคยส่งข้อมูล for a sensor that never reported', () => {
  expect(sensorValueText({ state: 'active', online: true, temp: 24 })).toBe('24.0 °C');
  expect(sensorValueText({ state: 'active', online: false, neverReported: false })).toBe('ออฟไลน์');
  expect(sensorValueText({ state: 'active', online: false, neverReported: true })).toBe('ยังไม่เคยส่งข้อมูล');
  expect(sensorValueText({ state: 'disabled', online: false })).toBe('ปิดใช้');
  expect(sensorFill({ state: 'active', online: false, neverReported: true })).toBe(SENSOR_GREY);
});
