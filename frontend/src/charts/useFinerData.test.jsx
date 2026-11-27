import { test, expect, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useFinerData } from './useFinerData.js';
import { finerBucket } from './zoom.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 10, 3, 3, 0);
const BASE = ['coarse'];

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const props = (over = {}) => ({
  domain: null,
  base: BASE,
  bucketFor: (span) => finerBucket(span, '1h'),
  fetchSpan: vi.fn(),
  depsKey: 'ids=1',
  debounceMs: 0,
  ...over,
});

test('not zoomed: the base data, no request', () => {
  const p = props();
  const { result } = renderHook((x) => useFinerData(x), { initialProps: p });
  expect(result.current).toEqual({ data: BASE, loading: false });
  expect(p.fetchSpan).not.toHaveBeenCalled();
});

test('zoomed into a small span: asks for that span with the finer bucket, keeps the coarse data until it arrives', async () => {
  const d = deferred();
  const p = props({ fetchSpan: vi.fn(() => d.promise) });
  const { result, rerender } = renderHook((x) => useFinerData(x), { initialProps: p });
  rerender({ ...p, domain: [T0, T0 + 2 * HOUR] });
  await waitFor(() => expect(p.fetchSpan).toHaveBeenCalledWith(T0, T0 + 2 * HOUR, 'raw'));
  expect(result.current.loading).toBe(true);
  expect(result.current.data).toBe(BASE); // no flicker: still the old picture
  await act(async () => d.resolve(['fine']));
  expect(result.current).toEqual({ data: ['fine'], loading: false });
});

test('a stale response (an older zoom) is ignored', async () => {
  const first = deferred();
  const second = deferred();
  const fetchSpan = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const p = props({ fetchSpan });
  const { result, rerender } = renderHook((x) => useFinerData(x), { initialProps: p });
  rerender({ ...p, domain: [T0, T0 + 2 * HOUR] });
  await waitFor(() => expect(fetchSpan).toHaveBeenCalledTimes(1));
  rerender({ ...p, domain: [T0 + 3 * HOUR, T0 + 4 * HOUR] });
  await waitFor(() => expect(fetchSpan).toHaveBeenCalledTimes(2));
  await act(async () => second.resolve(['second']));
  expect(result.current.data).toEqual(['second']);
  await act(async () => first.resolve(['first-late']));
  expect(result.current.data).toEqual(['second']);
});

test('no finer bucket than what is loaded (bucketFor says null): never asks', async () => {
  const p = props({ bucketFor: () => null });
  const { result, rerender } = renderHook((x) => useFinerData(x), { initialProps: p });
  rerender({ ...p, domain: [T0, T0 + HOUR] });
  expect(p.fetchSpan).not.toHaveBeenCalled();
  expect(result.current).toEqual({ data: BASE, loading: false });
});

test('zooming further inside data already fetched does not ask again; reset goes back to the base', async () => {
  const fetchSpan = vi.fn(async () => ['fine']);
  const p = props({ fetchSpan });
  const { result, rerender } = renderHook((x) => useFinerData(x), { initialProps: p });
  rerender({ ...p, domain: [T0, T0 + 4 * HOUR] });
  await waitFor(() => expect(result.current.data).toEqual(['fine']));
  rerender({ ...p, domain: [T0 + HOUR, T0 + 2 * HOUR] });
  expect(fetchSpan).toHaveBeenCalledTimes(1);
  expect(result.current.data).toEqual(['fine']);
  rerender({ ...p, domain: null });
  expect(result.current.data).toBe(BASE);
});

test('another key (other sensors / values) does not reuse the fetched data and asks again', async () => {
  const fetchSpan = vi.fn(async () => ['fine']);
  const p = props({ fetchSpan });
  const { result, rerender } = renderHook((x) => useFinerData(x), { initialProps: { ...p, domain: [T0, T0 + HOUR] } });
  await waitFor(() => expect(result.current.data).toEqual(['fine']));
  rerender({ ...p, domain: [T0, T0 + HOUR], depsKey: 'ids=1|raw' });
  expect(result.current.data).toBe(BASE);
  await waitFor(() => expect(fetchSpan).toHaveBeenCalledTimes(2));
});

test('an answer with nothing in it (fetchSpan gives null) keeps the coarse data and is not asked again', async () => {
  const fetchSpan = vi.fn(async () => null);
  const p = props({ fetchSpan });
  const { result, rerender } = renderHook((x) => useFinerData(x), { initialProps: p });
  rerender({ ...p, domain: [T0, T0 + HOUR] });
  await waitFor(() => expect(fetchSpan).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.data).toBe(BASE);
  rerender({ ...p, domain: [T0 + 10 * MIN, T0 + 40 * MIN] });
  await act(async () => {});
  expect(fetchSpan).toHaveBeenCalledTimes(1);
  expect(result.current.data).toBe(BASE);
});

test('a failed request keeps the coarse data and stops the loading hint', async () => {
  const fetchSpan = vi.fn(() => Promise.reject(new Error('boom')));
  const p = props({ fetchSpan });
  const { result, rerender } = renderHook((x) => useFinerData(x), { initialProps: p });
  rerender({ ...p, domain: [T0, T0 + HOUR] });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.data).toBe(BASE);
});

test('moving the window quickly (slider) waits for the debounce, then asks once', async () => {
  vi.useFakeTimers();
  try {
    const fetchSpan = vi.fn(async () => ['fine']);
    const p = props({ fetchSpan, debounceMs: 200 });
    const { rerender } = renderHook((x) => useFinerData(x), { initialProps: p });
    rerender({ ...p, domain: [T0, T0 + HOUR] });
    rerender({ ...p, domain: [T0 + MIN, T0 + HOUR + MIN] });
    rerender({ ...p, domain: [T0 + 2 * MIN, T0 + HOUR + 2 * MIN] });
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(fetchSpan).toHaveBeenCalledTimes(1);
    expect(fetchSpan).toHaveBeenCalledWith(T0 + 2 * MIN, T0 + HOUR + 2 * MIN, 'raw');
  } finally {
    vi.useRealTimers();
  }
});
