import { test, expect } from 'vitest';
import { AC_REASON, reasonText, roomNoDataReason } from './acReason.js';

test('every backend reason code has Thai text', () => {
  expect(AC_REASON.no_sensors).toBe('ห้องนี้ยังไม่มีเซนเซอร์');
  expect(AC_REASON.no_online_sensors).toBe('ไม่มีเซนเซอร์ใกล้เคียงที่ออนไลน์');
  expect(reasonText('too_far')).toMatch(/ไกล/);
  expect(reasonText('no_estimate')).toMatch(/ค่าประมาณ/);
  expect(reasonText(null)).toBeNull();
  expect(reasonText('unknown_code')).toBeNull();
});

test('roomNoDataReason: no placed sensor → ห้องนี้ยังไม่มีเซนเซอร์; placed but all offline → ไม่มีเซนเซอร์ที่ออนไลน์', () => {
  expect(roomNoDataReason([])).toBe('ห้องนี้ยังไม่มีเซนเซอร์');
  expect(roomNoDataReason([{ x_m: null, y_m: null, online: true, state: 'active' }])).toBe('ห้องนี้ยังไม่มีเซนเซอร์');
  expect(roomNoDataReason([{ x_m: 1, y_m: 1, online: false, state: 'active' }])).toBe('ไม่มีเซนเซอร์ใกล้เคียงที่ออนไลน์');
  expect(roomNoDataReason([{ x_m: 1, y_m: 1, online: true, state: 'active' }])).toBeNull();
  expect(roomNoDataReason([{ x_m: 1, y_m: 1, online: true, state: 'unassigned' }])).toBe('ห้องนี้ยังไม่มีเซนเซอร์');
});
