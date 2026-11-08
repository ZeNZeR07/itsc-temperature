import { describe, test, expect } from 'vitest';
import { normalizeMac, formatMac, macError, sensorTitle, gatewayLabel, hasAutoName } from './mac.js';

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
  test('sensorTitle: a centre-less sensor with only the gateway label is called by its MAC; named or placed ones keep their name', () => {
    const mac = 'a4c138000007';
    expect(sensorTitle({ mac, name: 'MI_C', room_id: null })).toBe('a4:c1:38:00:00:07');
    expect(sensorTitle({ mac, name: 'MI_A4C138000007', room_id: null })).toBe('a4:c1:38:00:00:07');
    expect(sensorTitle({ mac, name: 'ตัวสำรอง', room_id: null })).toBe('ตัวสำรอง');
    expect(sensorTitle({ mac, name: 'MI_C', room_id: 1 })).toBe('MI_C');
    expect(hasAutoName({ mac, name: 'โต๊ะ' })).toBe(false);
  });
  test('gatewayLabel: grey label only when it adds something beyond the MAC', () => {
    const mac = 'a4c138000007';
    expect(gatewayLabel({ mac, name: 'MI_C', room_id: null })).toBe('MI_C');
    expect(gatewayLabel({ mac, name: 'MI_A4C138000007', room_id: null })).toBeNull();
    expect(gatewayLabel({ mac, name: 'ตัวสำรอง', room_id: null })).toBeNull();
    expect(gatewayLabel({ mac, name: 'MI_C', room_id: 1 })).toBeNull();
  });
});
