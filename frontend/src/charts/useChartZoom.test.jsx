import { test, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useChartZoom } from './useChartZoom.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 10, 3, 3, 0);
const FULL = [T0, T0 + 24 * HOUR];

test('starts unzoomed on the full range', () => {
  const { result } = renderHook(() => useChartZoom({ full: FULL, resetKey: 'a' }));
  expect(result.current.zoomed).toBe(false);
  expect(result.current.domain).toBeNull();
  expect(result.current.view).toEqual(FULL);
  expect(result.current.canZoom).toBe(true);
});

test('selecting a span zooms to it, whichever way it was dragged', () => {
  const { result } = renderHook(() => useChartZoom({ full: FULL, resetKey: 'a' }));
  act(() => result.current.zoomTo(T0 + 5 * HOUR, T0 + 2 * HOUR));
  expect(result.current.zoomed).toBe(true);
  expect(result.current.domain).toEqual([T0 + 2 * HOUR, T0 + 5 * HOUR]);
  expect(result.current.view).toEqual([T0 + 2 * HOUR, T0 + 5 * HOUR]);
});

test('a span under 5 minutes is widened to 5 minutes', () => {
  const { result } = renderHook(() => useChartZoom({ full: FULL, resetKey: 'a' }));
  act(() => result.current.zoomTo(T0 + HOUR, T0 + HOUR + 30_000));
  const [a, b] = result.current.domain;
  expect(b - a).toBe(5 * MIN);
});

test('selecting the whole range is the same as not zoomed; reset clears the zoom', () => {
  const { result } = renderHook(() => useChartZoom({ full: FULL, resetKey: 'a' }));
  act(() => result.current.zoomTo(T0 + HOUR, T0 + 3 * HOUR));
  expect(result.current.zoomed).toBe(true);
  act(() => result.current.reset());
  expect(result.current.zoomed).toBe(false);
  act(() => result.current.zoomTo(T0 - HOUR, T0 + 30 * HOUR));
  expect(result.current.zoomed).toBe(false);
});

test('changing the reset key (range, sensor, centre) drops the zoom in the same render', () => {
  const seen = [];
  const { result, rerender } = renderHook(({ k }) => {
    const z = useChartZoom({ full: FULL, resetKey: k });
    seen.push(z.zoomed);
    return z;
  }, { initialProps: { k: 'a' } });
  act(() => result.current.zoomTo(T0 + HOUR, T0 + 3 * HOUR));
  seen.length = 0;
  rerender({ k: 'b' });
  expect(result.current.zoomed).toBe(false);
  expect(seen[0]).toBe(false); // never rendered the old zoom against the new data
});

test('new data does not drop the zoom; no zoom is possible without a usable range', () => {
  const { result, rerender } = renderHook(({ f }) => useChartZoom({ full: f, resetKey: 'a' }), { initialProps: { f: FULL } });
  act(() => result.current.zoomTo(T0 + HOUR, T0 + 3 * HOUR));
  rerender({ f: [T0, T0 + 25 * HOUR] });
  expect(result.current.zoomed).toBe(true);
  rerender({ f: null });
  expect(result.current.canZoom).toBe(false);
  act(() => result.current.zoomTo(T0, T0 + HOUR));
  expect(result.current.view).toBeNull();
});
