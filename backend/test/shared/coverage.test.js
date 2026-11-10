import { test, expect } from 'vitest';
import { enoughCoverage, coverageMinPctOf, notEnoughDataText, coverageText, DEFAULT_COVERAGE_MIN_PCT } from '../../../shared/coverage.js';

test('threshold: default 50, below = not enough, at the threshold = enough', () => {
  expect(DEFAULT_COVERAGE_MIN_PCT).toBe(50);
  expect(enoughCoverage(49.9)).toBe(false);
  expect(enoughCoverage(50)).toBe(true);
  expect(enoughCoverage(4, 3)).toBe(true);
  expect(enoughCoverage(4, 50)).toBe(false);
  expect(enoughCoverage(null)).toBe(false);
  expect(enoughCoverage(undefined)).toBe(false);
});

test('a missing or out-of-range setting falls back to 50', () => {
  expect(coverageMinPctOf(undefined)).toBe(50);
  expect(coverageMinPctOf(null)).toBe(50);
  expect(coverageMinPctOf(150)).toBe(50);
  expect(coverageMinPctOf(0)).toBe(0);
  expect(coverageMinPctOf(80)).toBe(80);
});

test('texts', () => {
  expect(notEnoughDataText(4.2)).toBe('ข้อมูลไม่พอ (ครบ 4%)');
  expect(coverageText(99.6)).toBe('ความครบถ้วนของข้อมูล 100%');
  expect(notEnoughDataText(null)).toBe('ข้อมูลไม่พอ (ครบ 0%)');
});
