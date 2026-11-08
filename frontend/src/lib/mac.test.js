import { describe, test, expect } from 'vitest';
import { normalizeMac, formatMac, macError } from './mac.js';

describe('MAC helpers', () => {
  test('normalizeMac accepts colons, dashes, spaces and upper case', () => {
    expect(normalizeMac('A4:C1:38:41:67:E1')).toBe('a4c1384167e1');
    expect(normalizeMac('a4-c1-38-41-67-e1')).toBe('a4c1384167e1');
    expect(normalizeMac(' a4c1384167e1 ')).toBe('a4c1384167e1');
  });
  test('normalizeMac rejects anything that is not 12 hex digits', () => {
    expect(normalizeMac('a4c1384167')).toBeNull();
    expect(normalizeMac('zz:c1:38:41:67:e1')).toBeNull();
    expect(normalizeMac('')).toBeNull();
  });
  test('formatMac shows aa:bb:cc:dd:ee:ff', () => {
    expect(formatMac('a4c1384167e1')).toBe('a4:c1:38:41:67:e1');
    expect(formatMac(null)).toBe('-');
  });
  test('macError explains the problem in Thai', () => {
    expect(macError('')).toBe('กรุณากรอก MAC');
    expect(macError('123')).toBe('MAC ต้องเป็นเลขฐานสิบหก 12 หลัก เช่น A4:C1:38:XX:XX:XX');
    expect(macError('A4C1384167E1')).toBeNull();
  });
});
