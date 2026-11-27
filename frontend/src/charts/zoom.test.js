import { describe, test, expect } from 'vitest';
import { MIN_SPAN_MS, bucketForSpan, clampDomain, clusterMarks, finerBucket, formatSpanText, tickAnchor, timeTicks } from './zoom.js';

const MIN = 60_000;
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 10, 3, 3, 0); // 3 Nov 2026 10:00 Bangkok

test('clampDomain: orders the two ends and keeps at least 5 minutes', () => {
  const full = [T0, T0 + DAY];
  expect(MIN_SPAN_MS).toBe(5 * MIN);
  expect(clampDomain([T0 + 3 * HOUR, T0 + HOUR], full)).toEqual([T0 + HOUR, T0 + 3 * HOUR]);
  const [a, b] = clampDomain([T0 + HOUR, T0 + HOUR + MIN], full);
  expect(b - a).toBe(5 * MIN);
  expect(a).toBeLessThanOrEqual(T0 + HOUR);
  expect(b).toBeGreaterThanOrEqual(T0 + HOUR + MIN);
});

test('clampDomain: stays inside the data, shifting a too-short span at the edge instead of shrinking it', () => {
  const full = [T0, T0 + DAY];
  expect(clampDomain([T0 - HOUR, T0 + HOUR], full)).toEqual([T0, T0 + HOUR]);
  expect(clampDomain([T0 + DAY - 2 * MIN, T0 + DAY + HOUR], full)).toEqual([T0 + DAY - 5 * MIN, T0 + DAY]);
});

test('clampDomain: whole milliseconds only (a mouse drag gives fractions; the API accepts integer from/to only, else 400)', () => {
  const d = clampDomain([T0 + HOUR + 0.3157, T0 + 3 * HOUR + 0.6843], [T0, T0 + DAY]);
  expect(d.every(Number.isInteger)).toBe(true);
  expect(clampDomain([T0 + HOUR + 0.4, T0 + HOUR + MIN + 0.4], [T0, T0 + DAY]).every(Number.isInteger)).toBe(true);
});

test('clampDomain: null when the whole range is selected (not zoomed) or the data is shorter than the minimum', () => {
  expect(clampDomain([T0 - 5, T0 + DAY + 5], [T0, T0 + DAY])).toBeNull();
  expect(clampDomain([T0, T0 + 2 * MIN], [T0, T0 + 4 * MIN])).toBeNull();
  expect(clampDomain([T0, T0 + HOUR], null)).toBeNull();
  expect(clampDomain([NaN, T0], [T0, T0 + DAY])).toBeNull();
});

test('bucketForSpan follows the backend auto rule: raw up to 6 h, 1 minute up to 7 days, else 1 hour', () => {
  expect(bucketForSpan(5 * MIN)).toBe('raw');
  expect(bucketForSpan(6 * HOUR)).toBe('raw');
  expect(bucketForSpan(6 * HOUR + MIN)).toBe('1m');
  expect(bucketForSpan(7 * DAY)).toBe('1m');
  expect(bucketForSpan(7 * DAY + MIN)).toBe('1h');
});

test('finerBucket: only a strictly finer bucket than the one already loaded is worth a request', () => {
  expect(finerBucket(2 * HOUR, '1h')).toBe('raw');
  expect(finerBucket(2 * DAY, '1h')).toBe('1m');
  expect(finerBucket(2 * HOUR, '1m')).toBe('raw');
  expect(finerBucket(2 * DAY, '1m')).toBeNull();
  expect(finerBucket(2 * HOUR, 'raw')).toBeNull();
  expect(finerBucket(20 * DAY, '1h')).toBeNull();
  expect(finerBucket(2 * HOUR, undefined)).toBeNull();
});

test('formatSpanText: Thai date/time, the date is not repeated inside one day', () => {
  const a = Date.UTC(2026, 10, 3, 7, 5); // 14:05 Bangkok
  expect(formatSpanText(a, a + 85 * MIN)).toBe('3 พ.ย. 2569 14:05 – 15:30');
  expect(formatSpanText(a, a + DAY)).toBe('3 พ.ย. 2569 14:05 – 4 พ.ย. 2569 14:05');
});

test('timeTicks: about 4-7 ticks on round Bangkok times', () => {
  const from = Date.UTC(2026, 10, 3, 3, 7); // 10:07 Bangkok
  const ticks = timeTicks(from, from + 6 * HOUR);
  expect(ticks.length).toBeGreaterThanOrEqual(3);
  expect(ticks.length).toBeLessThanOrEqual(8);
  for (const t of ticks) {
    expect(t).toBeGreaterThanOrEqual(from);
    expect(t).toBeLessThanOrEqual(from + 6 * HOUR);
    expect((t + 7 * HOUR) % HOUR).toBe(0); // whole Bangkok hours
  }
  const short = timeTicks(from, from + 12 * MIN);
  expect(short.every((t) => (t + 7 * HOUR) % MIN === 0)).toBe(true);
  expect(timeTicks(from, from)).toEqual([]);
});

describe('clusterMarks', () => {
  const view = [0, 1_000_000]; // 1000 px wide -> 1 px = 1000 ms
  test('marks closer than the threshold (px) join one cluster, in time order', () => {
    const marks = [{ id: 3, at: 500_000 }, { id: 1, at: 100_000 }, { id: 2, at: 108_000 }];
    const out = clusterMarks(marks, view, 1000, 12);
    expect(out.map((c) => c.items.map((m) => m.id))).toEqual([[1, 2], [3]]);
    expect(out[0].key).toBe(1);
    expect(out[0].pct).toBeCloseTo(10.4, 1);
  });
  test('marks outside the view are dropped; none = none', () => {
    expect(clusterMarks([{ id: 1, at: -5 }, { id: 2, at: 2_000_000 }], view, 1000, 12)).toEqual([]);
    expect(clusterMarks([], view, 1000, 12)).toEqual([]);
    expect(clusterMarks([{ id: 1, at: 5 }], null, 1000, 12)).toEqual([]);
  });
  test('a chain of marks each close to the next stays within the span threshold of the first (no endless chain)', () => {
    const marks = Array.from({ length: 5 }, (_, i) => ({ id: i, at: 100_000 + i * 8_000 }));
    const out = clusterMarks(marks, view, 1000, 12);
    expect(out.map((c) => c.items.length)).toEqual([2, 2, 1]);
  });
});

test('tickAnchor: labels near the edges grow inwards (no overlap with the Y axis, no clipping on the right)', () => {
  const from = T0;
  const to = T0 + 40 * HOUR;
  expect(tickAnchor(from, from, to, 0.15)).toBe('start');
  expect(tickAnchor(from + 4 * HOUR, from, to, 0.15)).toBe('start');
  expect(tickAnchor(from + 20 * HOUR, from, to, 0.15)).toBe('middle');
  expect(tickAnchor(to - HOUR, from, to, 0.15)).toBe('end');
  expect(tickAnchor(from, from, to, 0)).toBe('middle');
  expect(tickAnchor(from, from, from, 0.15)).toBe('middle');
});