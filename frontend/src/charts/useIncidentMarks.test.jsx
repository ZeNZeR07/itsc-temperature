import { test, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useIncidentMarks } from './useIncidentMarks.js';

const res = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
afterEach(() => vi.unstubAllGlobals());

const list = [
  { id: 1, type: 'temp_out_of_range', target_kind: 'sensor', target_id: 5, opened_at: 1000, detail: {} },
  { id: 2, type: 'temp_out_of_range', target_kind: 'sensor', target_id: 9, opened_at: 2000, detail: {} }, // another sensor
  { id: 3, type: 'ac_offline', target_kind: 'ac', target_id: 5, opened_at: 3000, detail: {} }, // not a sensor
];

test('asks for the incidents opened in the range of that centre and keeps those of the shown sensors, titled in Thai', async () => {
  const fetchMock = vi.fn(async () => res({ incidents: list }));
  vi.stubGlobal('fetch', fetchMock);
  const { result } = renderHook(() => useIncidentMarks({ roomId: 2, sensorIds: [5], from: 100, to: 9000 }));
  await waitFor(() => expect(result.current).toHaveLength(1));
  expect(fetchMock.mock.calls[0][0]).toBe('/api/incidents?from=100&to=9001&limit=200&roomId=2');
  expect(result.current[0]).toMatchObject({ id: 1, at: 1000 });
  expect(result.current[0].title).toMatch(/[฀-๿]/); // Thai
});

test('no centre filter when the sensor has no centre; nothing to ask without sensors or a range', async () => {
  const fetchMock = vi.fn(async () => res({ incidents: [] }));
  vi.stubGlobal('fetch', fetchMock);
  renderHook(() => useIncidentMarks({ roomId: null, sensorIds: [5], from: 100, to: 9000 }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(fetchMock.mock.calls[0][0]).toBe('/api/incidents?from=100&to=9001&limit=200');
  renderHook(() => useIncidentMarks({ roomId: 1, sensorIds: [], from: 100, to: 9000 }));
  renderHook(() => useIncidentMarks({ roomId: 1, sensorIds: [5], from: NaN, to: 9000 }));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('a failed request just means no marks', async () => {
  const fetchMock = vi.fn(async () => { throw new Error('offline'); });
  vi.stubGlobal('fetch', fetchMock);
  const { result } = renderHook(() => useIncidentMarks({ roomId: 1, sensorIds: [5], from: 100, to: 9000 }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(result.current).toEqual([]);
});

test('the mark carries the sensor name (the incident list gives it as target.name)', async () => {
  const fetchMock = vi.fn(async () => res({ incidents: [{ ...list[0], target: { name: 'เซนเซอร์ A' } }] }));
  vi.stubGlobal('fetch', fetchMock);
  const { result } = renderHook(() => useIncidentMarks({ roomId: 2, sensorIds: [5], from: 100, to: 9000 }));
  await waitFor(() => expect(result.current).toHaveLength(1));
  expect(result.current[0].sensorName).toBe('เซนเซอร์ A');
});

test('a long range with more than 200 incidents is read page by page (before = the oldest opened_at so far), nothing is dropped', async () => {
  const mk = (i) => ({ id: i, type: 'temp_out_of_range', target_kind: 'sensor', target_id: 5, opened_at: 100000 - i, detail: {} });
  const page1 = Array.from({ length: 200 }, (_, i) => mk(i + 1)); // newest first: opened_at 99999 … 99800
  const page2 = [mk(201), mk(202)];
  const fetchMock = vi.fn(async (url) => res({ incidents: String(url).includes('before=') ? page2 : page1 }));
  vi.stubGlobal('fetch', fetchMock);
  const { result } = renderHook(() => useIncidentMarks({ roomId: 2, sensorIds: [5], from: 100, to: 200000 }));
  await waitFor(() => expect(result.current).toHaveLength(202));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[1][0]).toContain('before=99800');
});

test('stops paging after a sane number of pages', async () => {
  let n = 0;
  const fetchMock = vi.fn(async () => res({ incidents: Array.from({ length: 200 }, (_, i) => ({ id: ++n, type: 'temp_out_of_range', target_kind: 'sensor', target_id: 5, opened_at: 1e6 - n, detail: {} })) }));
  vi.stubGlobal('fetch', fetchMock);
  renderHook(() => useIncidentMarks({ roomId: 2, sensorIds: [5], from: 100, to: 2e6 }));
  await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2));
  await new Promise((r) => setTimeout(r, 50));
  expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(10);
});
