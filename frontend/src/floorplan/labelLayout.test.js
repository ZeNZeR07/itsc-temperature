import { test, expect } from 'vitest';
import { pickVisibleLabels, labelFontMetres, ZOOM_STEPS, nextZoom } from './labelLayout.js';

const L = (key, x, y, text = 'AAAAAAAA') => ({ key, x, y, text });

test('keeps non-overlapping labels, drops a later one that overlaps an earlier one', () => {
  const kept = pickVisibleLabels([L('a', 5, 3), L('b', 5.5, 3.1), L('c', 20, 3)], 0.7);
  expect([...kept]).toEqual(['a', 'c']);
});

test('earlier items have priority (ACs first), later ones are the ones hidden', () => {
  const kept = pickVisibleLabels([L('b', 5.5, 3.1), L('a', 5, 3)], 0.7);
  expect(kept.has('b')).toBe(true);
  expect(kept.has('a')).toBe(false);
});

test('a smaller font (= more zoom) lets labels that overlapped appear', () => {
  const items = [L('a', 5, 3), L('b', 8, 3)];
  expect(pickVisibleLabels(items, 0.7).size).toBe(1);
  expect(pickVisibleLabels(items, 0.2).size).toBe(2);
});

test('label font in metres keeps a constant on-screen size: shrinks as zoom grows', () => {
  const f1 = labelFontMetres({ roomWidth: 24, basePx: 360, zoom: 1 });
  const f2 = labelFontMetres({ roomWidth: 24, basePx: 360, zoom: 2 });
  expect(f1).toBeCloseTo(f2 * 2, 5);
  // 11px at 15 px/m ≈ 0.73 m
  expect(f1).toBeCloseTo(11 / 15, 2);
});

test('zoom steps clamp at both ends', () => {
  expect(ZOOM_STEPS[0]).toBe(1);
  expect(nextZoom(1, 1)).toBeGreaterThan(1);
  expect(nextZoom(1, -1)).toBe(1);
  expect(nextZoom(ZOOM_STEPS.at(-1), 1)).toBe(ZOOM_STEPS.at(-1));
});
