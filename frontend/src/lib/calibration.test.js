import { test, expect } from 'vitest';
import { applyWarnings, formatCountdown, formatPointsSpan, formatSwing, formatOffset, offsetExplain, hasOffset, isCalibrated, referenceWarning, REFERENCE_WARN_C } from './calibration.js';

test('formatOffset: two decimals + unit, explicit + for a positive offset, missing -> 0.00', () => {
  expect(formatOffset(0.36)).toBe('+0.36 °C');
  expect(formatOffset(-0.5)).toBe('-0.50 °C');
  expect(formatOffset(0)).toBe('0.00 °C');
  expect(formatOffset(null)).toBe('0.00 °C');
});

test('hasOffset only when the offset is not zero; isCalibrated follows calibrated_at', () => {
  expect(hasOffset({ offset_c: -0.5 })).toBe(true);
  expect(hasOffset({ offset_c: 0 })).toBe(false);
  expect(hasOffset({})).toBe(false);
  expect(isCalibrated({ calibrated_at: 1 })).toBe(true);
  expect(isCalibrated({ calibrated_at: null, offset_c: 0 })).toBe(false);
  expect(isCalibrated({ calibrated_at: null, offset_c: -0.5 })).toBe(true);
});

test('referenceWarning: > 5 °C away from the sensor (a difference typed instead of a reading)', () => {
  expect(REFERENCE_WARN_C).toBe(5);
  expect(referenceWarning(-0.3, 24.6)).toMatch(/ค่าห่างจากเซนเซอร์เกิน 5 °C/);
  expect(referenceWarning(24.6, 24.6)).toBeNull();
  expect(referenceWarning(29.6, 24.6)).toBeNull(); // exactly 5 is fine
  expect(referenceWarning(30, 24.6)).not.toBeNull();
  expect(referenceWarning('', 24.6)).toBeNull();
  expect(referenceWarning(25, null)).toBeNull(); // no sensor value to compare with
});

test('offsetExplain says exactly what is added / subtracted', () => {
  expect(offsetExplain(0.36)).toMatch(/^ระบบจะบวก 0\.36 °C ให้ทุกค่าใหม่ของเซนเซอร์/);
  expect(offsetExplain(-0.4)).toMatch(/^ระบบจะลบ 0\.40 °C ให้ทุกค่าใหม่ของเซนเซอร์/);
  expect(offsetExplain(0)).toMatch(/ไม่ปรับค่า/);
  expect(offsetExplain(0.36)).toMatch(/ไม่ถูกคำนวณใหม่/);
});

test('applyWarnings: spread > 0.3 and |offset| > 2 each give their own warning', () => {
  expect(applyWarnings(null)).toEqual([]);
  expect(applyWarnings({ spread: 0.3, suggestedOffset: -2 })).toEqual([]);
  expect(applyWarnings({ spread: 0.31, suggestedOffset: 0.4 })).toEqual(['ค่ายังไม่นิ่ง — วางเครื่องวัดให้ติดเซนเซอร์แล้วรอเพิ่ม']);
  expect(applyWarnings({ spread: 0.1, suggestedOffset: 2.01 })).toEqual(['offset สูงผิดปกติ — ตรวจว่ากรอกค่าที่อ่านได้จริง']);
  expect(applyWarnings({ spread: 0.5, suggestedOffset: -3 })).toHaveLength(2);
});

test('formatCountdown m:ss rounds up and never goes below 0:00', () => {
  expect(formatCountdown(200_000)).toBe('3:20');
  expect(formatCountdown(300_000)).toBe('5:00');
  expect(formatCountdown(59_100)).toBe('1:00');
  expect(formatCountdown(-5)).toBe('0:00');
});

test('formatPointsSpan / formatSwing for the history table', () => {
  expect(formatPointsSpan(5, 25 * 60_000)).toBe('5 จุด · 25 นาที');
  expect(formatPointsSpan(5, 80 * 60_000)).toBe('5 จุด · 1 ชม. 20 นาที');
  expect(formatPointsSpan(5, 120 * 60_000)).toBe('5 จุด · 2 ชม.');
  expect(formatPointsSpan(5, 16_000)).toBe('5 จุด · ไม่ถึง 1 นาที');
  expect(formatPointsSpan(5, 59_000)).toBe('5 จุด · ไม่ถึง 1 นาที');
  expect(formatPointsSpan(5, 60_000)).toBe('5 จุด · 1 นาที');
  expect(formatPointsSpan(1, 0)).toBe('1 จุด');
  expect(formatPointsSpan(0, 0)).toBe('ยังไม่มีจุด');
  expect(formatSwing(0.15)).toBe('±0.15 °C');
  expect(formatSwing(null)).toBe('-');
});
