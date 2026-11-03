import { test, expect } from 'vitest';
import { normalizeMac, formatMac } from '../../src/modules/devices/mac.js';

test('normalizeMac accepts colon, dash or bare hex in any case and returns 12 lower-case hex', () => {
  expect(normalizeMac('A4:C1:38:41:67:E1')).toBe('a4c1384167e1');
  expect(normalizeMac('a4-c1-38-41-67-e1')).toBe('a4c1384167e1');
  expect(normalizeMac(' A4C1384167E1 ')).toBe('a4c1384167e1');
});

test('normalizeMac rejects wrong length, non-hex and mixed garbage', () => {
  for (const bad of ['', 'a4c1384167e', 'a4c1384167e1ff', 'g4c1384167e1', 'a4:c1:38:41:67', 'a4 c1 38 41 67 e1', 'a4::c1384167e1x', null, undefined, 42]) {
    expect(normalizeMac(bad)).toBeNull();
  }
});

test('formatMac shows aa:bb:cc:dd:ee:ff and leaves unknown shapes as they are', () => {
  expect(formatMac('a4c1384167e1')).toBe('a4:c1:38:41:67:e1');
  expect(formatMac('aa')).toBe('aa');
});
