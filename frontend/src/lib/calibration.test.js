import { test, expect } from 'vitest';
import { formatOffset, hasOffset, isCalibrated, referenceWarning, REFERENCE_WARN_C } from './calibration.js';

test('formatOffset: two decimals + unit, missing -> 0.00', () => {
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
