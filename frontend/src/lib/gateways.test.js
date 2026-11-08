import { test, expect } from 'vitest';
import { gwLabel, shortAgo, sortGateways } from './gateways.js';

test('gwLabel prefers a custom name over the topic', () => {
  expect(gwLabel({ topic: 'gw1', name: 'ชั้น 1' })).toBe('ชั้น 1');
  expect(gwLabel({ topic: 'gw1', name: 'gw1' })).toBe('gw1');
  expect(gwLabel({ topic: 'gw1', name: null })).toBe('gw1');
});

test('sortGateways puts offline first, then by name', () => {
  const sorted = sortGateways([
    { topic: 'b', name: 'b', online: true }, { topic: 'a', name: 'a', online: true }, { topic: 'z', name: 'z', online: false },
  ]);
  expect(sorted.map((g) => g.topic)).toEqual(['z', 'a', 'b']);
});

test('shortAgo is short Thai relative time', () => {
  const now = 10_000_000_000;
  expect(shortAgo(now - 20_000, now)).toBe('เมื่อสักครู่');
  expect(shortAgo(now - 12 * 60_000, now)).toBe('12 นาทีก่อน');
  expect(shortAgo(now - 3 * 3600_000, now)).toBe('3 ชม.ก่อน');
  expect(shortAgo(now - 2 * 86400_000, now)).toBe('2 วันก่อน');
});
