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

// ---- t8 fix round -----------------------------------------------------------------------------------------
import { labelBox, layoutLabels, rectsOverlap, clampZoom, pinchZoom, hideOverlappingRects } from './labelLayout.js';

test('labels near the left/right edge are clamped into [w/2, W − w/2] before the overlap check', () => {
  const font = 0.7;
  const w = 8 * font * 0.55; // 'AAAAAAAA'
  const left = layoutLabels([L('a', 0.1, 3)], font, 24).get('a');
  expect(left.x).toBeCloseTo(w / 2, 5);
  const right = layoutLabels([L('a', 23.95, 3)], font, 24).get('a');
  expect(right.x).toBeCloseTo(24 - w / 2, 5);
  // inside the plan: unchanged
  expect(layoutLabels([L('a', 10, 3)], font, 24).get('a').x).toBe(10);
  // a at x=0.1 spills out of the plan (-1.44..1.64) and would not touch b (1.96..); once clamped (0..3.08) it does
  const kept = layoutLabels([L('a', 0.1, 3), L('b', 3.5, 3)], font, 24);
  expect([...kept.keys()]).toEqual(['a']);
});

test('pickVisibleLabels without a width keeps the old behaviour (no clamping)', () => {
  expect([...pickVisibleLabels([L('a', 0.1, 3), L('b', 3.5, 3)], 0.7)]).toEqual(['a', 'b']);
});

test('Thai combining marks (vowels above/below, tone marks) do not widen the label box', () => {
  const font = 1;
  const plain = labelBox({ x: 0, y: 0, text: 'โตะกลาง' }, font); // 7 base characters
  const marked = labelBox({ x: 0, y: 0, text: 'โต๊ะกลาง' }, font); // + 1 tone mark
  expect(marked.x1 - marked.x0).toBeCloseTo(plain.x1 - plain.x0, 5);
  expect(marked.x1 - marked.x0).toBeCloseTo(7 * 0.55, 5);
  const above = labelBox({ x: 0, y: 0, text: 'ที่' }, font); // ท + ี + ่  → 1 base char
  expect(above.x1 - above.x0).toBeCloseTo(0.55, 5);
});

test('clampZoom / pinchZoom stay within the zoom range', () => {
  expect(clampZoom(0.2)).toBe(1);
  expect(clampZoom(99)).toBe(ZOOM_STEPS.at(-1));
  expect(clampZoom(2.123)).toBe(2.12);
  expect(pinchZoom(1, 100, 200)).toBe(2);
  expect(pinchZoom(2, 200, 100)).toBe(1);
  expect(pinchZoom(2, 100, 1000)).toBe(ZOOM_STEPS.at(-1));
  expect(pinchZoom(1, 0, 100)).toBe(1); // degenerate start distance
});

test('hideOverlappingRects hides later rects that overlap an earlier kept one (3D labels)', () => {
  const r = (l, t, w = 40, h = 14) => ({ left: l, top: t, right: l + w, bottom: t + h });
  const hidden = hideOverlappingRects([r(0, 0), r(20, 5), r(100, 0), r(110, 4)]);
  expect([...hidden].sort()).toEqual([1, 3]);
  expect(hideOverlappingRects([]).size).toBe(0);
});

test('layoutLabels: a label that does not fit falls back to its shorter `alt` text, then to the other side of the pin, before it is hidden', () => {
  const items = [
    { key: 'a', x: 5, y: 3, text: 'เซนเซอร์ 1 24.0 °C' },
    { key: 'b', x: 7.2, y: 3, text: 'เซนเซอร์พัก ปิดใช้', alt: 'ปิดใช้', altY: 3.9 },
    { key: 'c', x: 5.2, y: 3, text: 'เซนเซอร์ 3 23.0 °C', alt: '23.0 °C', altY: 3.9 },
  ];
  const out = layoutLabels(items, 0.3);
  expect(out.get('a').text).toBe('เซนเซอร์ 1 24.0 °C');
  expect(out.get('b')).toMatchObject({ text: 'ปิดใช้', y: 3 }); // short text fits on the same side
  expect(out.get('c')).toMatchObject({ text: 'เซนเซอร์ 3 23.0 °C', y: 3.9 }); // only fits below the pin (full text, g4 B1)
  expect(layoutLabels([items[0], { ...items[2], altY: undefined }], 0.3).has('c')).toBe(false); // nothing fits: hidden
});

test('obstacles (AC boxes, sensor circles) block a label; it falls back to alt / the other side / hidden', () => {
  const box = { x0: 4, x1: 6, y0: 2, y1: 4 };
  // sits on the obstacle → hidden when there is no alternative
  expect(layoutLabels([L('a', 5, 3.2, 'AAAA')], 0.5, null, [box]).has('a')).toBe(false);
  // same label with a free spot on the other side of the pin is moved there
  const moved = layoutLabels([{ ...L('a', 5, 3.2, 'AAAA'), alt: 'AAAA', altY: 6 }], 0.5, null, [box]);
  expect(moved.get('a').y).toBe(6);
  // away from the obstacle: untouched
  expect(layoutLabels([L('a', 12, 3, 'AAAA')], 0.5, null, [box]).get('a').y).toBe(3);
});

test('an obstacle does not block the label of its own pin (owner)', () => {
  const box = { x0: 4, x1: 6, y0: 2, y1: 4, owner: 'a' };
  expect(layoutLabels([L('a', 5, 3.2, 'AAAA')], 0.5, null, [box]).has('a')).toBe(true);
  expect(layoutLabels([L('b', 5, 3.2, 'AAAA')], 0.5, null, [box]).has('b')).toBe(false);
});

test('rectsOverlap: touching edges do not overlap', () => {
  expect(rectsOverlap({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 10, top: 0, right: 20, bottom: 10 })).toBe(false);
  expect(rectsOverlap({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 9, top: 9, right: 20, bottom: 20 })).toBe(true);
});

// ---- g4 B1: labels at the walls ---------------------------------------------------------------------------
test('B1: a pin at y=0 gets its full label below the pin instead of one outside the plan (depth given)', () => {
  const font = 0.5;
  const item = { key: 's', x: 5.3, y: 0 - 0.25 - 0.12, text: 'เคาน์เตอร์ 24.0 °C', alt: '24.0 °C', altY: 0.25 + 0.05 + font * 1.3 };
  const out = layoutLabels([item], font, 23, [], 4);
  const got = out.get('s');
  expect(got).toBeDefined();
  expect(got.text).toBe('เคาน์เตอร์ 24.0 °C'); // the full text, not only the value
  const box = labelBox(got, font);
  expect(box.y0).toBeGreaterThanOrEqual(0);
  expect(box.y1).toBeLessThanOrEqual(4);
});

test('B1: a label that would leave the plan at the bottom wall moves to the other side; without depth nothing changes', () => {
  const font = 0.5;
  const item = { key: 'a', x: 5, y: 3.95, text: '~24.0 °C', alt: '~24.0 °C', altY: 2.9 };
  expect(layoutLabels([item], font, 23, [], 4).get('a').y).toBe(2.9);
  expect(layoutLabels([item], font, 23, []).get('a').y).toBe(3.95); // depth omitted: old behaviour
});

test('B1: hidden (not drawn outside) when no position fits inside the plan', () => {
  const item = { key: 'a', x: 5, y: -0.4, text: 'AAAA', alt: 'AAAA', altY: -0.2 };
  expect(layoutLabels([item], 0.5, 23, [], 4).has('a')).toBe(false);
});

// ---- g4 part 2.4: a wide room on a phone opens zoomed in so the plan is readable ----------------------------
import { initialPhoneZoom, MIN_PHONE_PLAN_PX } from './labelLayout.js';

test('initialPhoneZoom: a wide, flat room (24 × 6 m on a 358 px screen) opens at 200%; rooms that are already tall enough stay at 100%', () => {
  expect(initialPhoneZoom({ roomWidth: 23.88, roomDepth: 6.31, basePx: 358 })).toBe(2);
  expect(initialPhoneZoom({ roomWidth: 23.88, roomDepth: 4, basePx: 358 })).toBe(3); // 60 px tall at 100%, needs 3× to reach ≥ 160
  expect(initialPhoneZoom({ roomWidth: 8, roomDepth: 6, basePx: 358 })).toBe(1); // 268 px tall already
  expect(initialPhoneZoom({ roomWidth: 0, roomDepth: 6, basePx: 358 })).toBe(1); // bad data: no zoom
  expect(MIN_PHONE_PLAN_PX).toBeGreaterThan(100);
});
