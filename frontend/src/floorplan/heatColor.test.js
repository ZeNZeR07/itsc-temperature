import { test, expect } from 'vitest';
import { heatRgb, heatColor } from './heatColor.js';

test('at tMin the colour is blue-dominant', () => {
  const [r, g, b] = heatRgb(18, 18, 26);
  expect(b).toBeGreaterThan(r);
  expect(b).toBeGreaterThan(g);
});

test('mid range is green-dominant', () => {
  const [r, g, b] = heatRgb(20.7, 18, 26); // ~1/3 of the way
  expect(g).toBeGreaterThan(r);
  expect(g).toBeGreaterThan(b);
});

test('at tMax the colour is orange (red high, blue low)', () => {
  const [r, , b] = heatRgb(26, 18, 26);
  expect(r).toBeGreaterThan(200);
  expect(b).toBeLessThan(80);
});

test('below tMin is a deeper blue than tMin; above tMax is red-ish', () => {
  const low = heatRgb(10, 18, 26);
  const atMin = heatRgb(18, 18, 26);
  expect(low[2]).toBeLessThan(atMin[2]); // darker
  expect(low[2]).toBeGreaterThan(low[0]);
  const hot = heatRgb(35, 18, 26);
  expect(hot[0]).toBeGreaterThan(hot[1]);
  expect(hot[0]).toBeGreaterThan(hot[2]);
});

test('heatColor returns a CSS rgb() string', () => {
  expect(heatColor(22, 18, 26)).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
});
