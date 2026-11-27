import { test, expect } from 'vitest';
import { closedSpans, openSpans } from './openHours.js';
import { openWindows } from '../../../backend/src/modules/devices/hours.js';

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const bkk = (y, m, d, h = 0, min = 0) => Date.UTC(y, m - 1, d, h, min) - 7 * HOUR;
// Mon-Fri 08:00-20:00, Saturday 09:00-13:00, Sunday closed (same sample as the centre page)
const HOURS = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_time: '08:00', close_time: '20:00' })).concat({ weekday: 6, open_time: '09:00', close_time: '13:00' });

test('no hours set = never closed (24 h centre)', () => {
  expect(closedSpans([], 0, DAY)).toEqual([]);
  expect(closedSpans(undefined, 0, DAY)).toEqual([]);
  expect(closedSpans(null, 0, DAY)).toEqual([]);
});

test('closed spans are the gaps between the open windows, clipped to the period', () => {
  // Monday 2 Nov 2026 06:00 -> Tuesday 3 Nov 2026 10:00
  const from = bkk(2026, 11, 2, 6);
  const to = bkk(2026, 11, 3, 10);
  expect(closedSpans(HOURS, from, to)).toEqual([
    { from, to: bkk(2026, 11, 2, 8) },
    { from: bkk(2026, 11, 2, 20), to: bkk(2026, 11, 3, 8) },
  ]);
});

test('a whole closed day (Sunday) is one span', () => {
  const from = bkk(2026, 11, 8, 0); // Sunday
  const to = bkk(2026, 11, 8, 23, 59);
  expect(closedSpans(HOURS, from, to)).toEqual([{ from, to }]);
});

test('the open windows agree with the backend helper (devices/hours.js) over a fortnight', () => {
  const from = bkk(2026, 11, 1, 3, 17);
  const to = from + 14 * DAY;
  const backend = openWindows(HOURS, from, to, 'Asia/Bangkok');
  expect(openSpans(HOURS, from, to)).toEqual(backend);
});

test('an empty or reversed period gives nothing', () => {
  expect(closedSpans(HOURS, 100, 100)).toEqual([]);
  expect(closedSpans(HOURS, 200, 100)).toEqual([]);
});
