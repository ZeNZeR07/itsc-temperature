import { test, expect } from 'vitest';
import { formatTemp, formatDateTime, roleLabel } from './format.js';

test('formatTemp formats one decimal with unit', () => {
  expect(formatTemp(24.7)).toBe('24.7 °C');
  expect(formatTemp(24)).toBe('24.0 °C');
});

test('formatTemp(null) is ไม่มีข้อมูล, never 0', () => {
  expect(formatTemp(null)).toBe('ไม่มีข้อมูล');
  expect(formatTemp(undefined)).toBe('ไม่มีข้อมูล');
});

test('formatDateTime uses Buddhist year in Asia/Bangkok', () => {
  // 2026-11-03T07:05:00Z = 14:05 Bangkok
  expect(formatDateTime(Date.UTC(2026, 10, 3, 7, 5))).toBe('3/11/2569 14:05');
});

test('roleLabel', () => {
  expect(roleLabel('admin')).toBe('admin');
  expect(roleLabel('staff')).toBe('เจ้าหน้าที่');
  expect(roleLabel('viewer')).toBe('ผู้เข้าชม');
});
