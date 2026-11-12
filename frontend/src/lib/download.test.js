import { test, expect, vi, afterEach } from 'vitest';
import { downloadFile, filenameFrom } from './download.js';

afterEach(() => vi.unstubAllGlobals());

test('filenameFrom reads Content-Disposition (plain and RFC 5987) and falls back', () => {
  expect(filenameFrom('attachment; filename="readings-1-2.csv"', 'x.csv')).toBe('readings-1-2.csv');
  // the server sends an ASCII fallback plus the readable Thai name in filename*
  const thai = 'ประวัติ-ITSC Corner-2569-11-11_2569-11-12.csv';
  expect(filenameFrom(`attachment; filename="history-2569-11-11_2569-11-12.csv"; filename*=UTF-8''${encodeURIComponent(thai)}`, 'x.csv')).toBe(thai);
  expect(filenameFrom("attachment; filename*=UTF-8''%E0%B8%A3%E0%B8%B2%E0%B8%A2%E0%B8%87%E0%B8%B2%E0%B8%99.pdf", 'x.pdf')).toBe('รายงาน.pdf');
  expect(filenameFrom(null, 'fallback.csv')).toBe('fallback.csv');
});

function stubDom() {
  const created = vi.fn(() => 'blob:x');
  const revoked = vi.fn();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked }));
  const state = { last: null };
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function fake() { state.last = this; });
  return { created, revoked, click, state };
}

test('downloadFile fetches with the session cookie and saves the blob under the server filename', async () => {
  const dom = stubDom();
  const fetchMock = vi.fn(async () => ({ ok: true, status: 200, headers: { get: () => 'attachment; filename="r.csv"' }, blob: async () => new Blob(['a']) }));
  vi.stubGlobal('fetch', fetchMock);
  await downloadFile('/api/reports/readings.csv?x=1', 'fallback.csv');
  expect(fetchMock).toHaveBeenCalledWith('/api/reports/readings.csv?x=1', { credentials: 'include' });
  expect(dom.click).toHaveBeenCalledTimes(1);
  expect(dom.state.last.download).toBe('r.csv');
  await vi.waitFor(() => expect(dom.revoked).toHaveBeenCalled());
});

test('a failed export throws an ApiError-like with the server error code (so the page can say it in Thai)', async () => {
  stubDom();
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ error: 'forbidden' }), headers: { get: () => null } })));
  await expect(downloadFile('/api/reports/x', 'f.csv')).rejects.toMatchObject({ status: 403, body: { error: 'forbidden' } });
});
