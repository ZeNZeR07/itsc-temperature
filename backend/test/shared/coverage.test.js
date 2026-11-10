import { test, expect } from 'vitest';
import { enoughCoverage, coverageMinPctOf, notEnoughDataText, coverageText, coveragePctText, DEFAULT_COVERAGE_MIN_PCT } from '../../../shared/coverage.js';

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

test('some data but under 1% is "<1%", never a rounded "0%"; no data at all is 0%', () => {
  expect(coveragePctText(0.3)).toBe('<1%');
  expect(coveragePctText(0.99)).toBe('<1%');
  expect(coveragePctText(1)).toBe('1%');
  expect(coveragePctText(0)).toBe('0%');
  expect(coveragePctText(null)).toBe('0%');
  expect(coveragePctText(undefined)).toBe('0%');
  expect(coveragePctText(99.6)).toBe('100%');
  expect(notEnoughDataText(0.3)).toBe('ข้อมูลไม่พอ (ครบ <1%)');
  expect(coverageText(0.3)).toBe('ความครบถ้วนของข้อมูล <1%');
});
