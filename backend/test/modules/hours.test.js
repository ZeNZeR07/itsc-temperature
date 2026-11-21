import { test, expect } from 'vitest';
import { getOpenWindow, isOpenAt, minutesSinceOpen, validateHours } from '../../src/modules/devices/hours.js';

const MIN = 60000;
// Asia/Bangkok is UTC+7: local HH:MM on 2026-11-DD = Date.UTC(2026, 10, DD, HH - 7, MM)
const bkk = (day, hh, mm = 0) => Date.UTC(2026, 10, day, hh - 7, mm);
// 2026-11-02 is a Monday, 2026-11-07 Saturday, 2026-11-08 Sunday
const HOURS = [
  ...[1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_time: '08:00', close_time: '20:00' })),
  { weekday: 6, open_time: '09:00', close_time: '13:00' },
];

test('weekday 08:00-20:00: window, open/closed edges and minutes since open', () => {
  expect(getOpenWindow(HOURS, bkk(3, 10))).toEqual({ openMs: bkk(3, 8), closeMs: bkk(3, 20) });
  expect(isOpenAt(HOURS, bkk(3, 7, 59))).toBe(false);
  expect(isOpenAt(HOURS, bkk(3, 8))).toBe(true);
  expect(isOpenAt(HOURS, bkk(3, 19, 59))).toBe(true);
  expect(isOpenAt(HOURS, bkk(3, 20))).toBe(false);
  expect(minutesSinceOpen(HOURS, bkk(3, 9))).toBe(60);
  expect(minutesSinceOpen(HOURS, bkk(3, 9) + 30000)).toBe(60);
  expect(minutesSinceOpen(HOURS, bkk(3, 7))).toBe(-60);
});

test('Saturday 09:00-13:00 uses its own hours', () => {
  expect(getOpenWindow(HOURS, bkk(7, 10))).toEqual({ openMs: bkk(7, 9), closeMs: bkk(7, 13) });
  expect(isOpenAt(HOURS, bkk(7, 8, 30))).toBe(false);
  expect(isOpenAt(HOURS, bkk(7, 12, 59))).toBe(true);
  expect(isOpenAt(HOURS, bkk(7, 14))).toBe(false);
  expect(minutesSinceOpen(HOURS, bkk(7, 10))).toBe(60);
});

test('a weekday without a row (Sunday) is closed all day', () => {
  expect(getOpenWindow(HOURS, bkk(8, 10))).toBeNull();
  expect(isOpenAt(HOURS, bkk(8, 10))).toBe(false);
  expect(minutesSinceOpen(HOURS, bkk(8, 10))).toBeNull();
  expect(isOpenAt([], bkk(3, 10))).toBe(false);
  expect(isOpenAt(null, bkk(3, 10))).toBe(false);
});

test('the local day is used, not the UTC day (00:30 Bangkok is still the previous UTC day)', () => {
  const sat = [{ weekday: 6, open_time: '00:00', close_time: '01:00' }];
  expect(isOpenAt(sat, bkk(7, 0, 30))).toBe(true); // Sat 00:30 local = Fri 17:30 UTC
  expect(minutesSinceOpen(sat, bkk(7, 0, 30))).toBe(30);
});

test('other time zones go through Intl', () => {
  const at = Date.UTC(2026, 10, 3, 15, 0); // Tue 10:00 in America/New_York (UTC-5 in November)
  expect(getOpenWindow(HOURS, at, 'America/New_York')).toEqual({
    openMs: Date.UTC(2026, 10, 3, 13, 0), closeMs: Date.UTC(2026, 10, 4, 1, 0),
  });
  expect(isOpenAt(HOURS, at + 11 * 60 * MIN, 'America/New_York')).toBe(false);
});

test('validateHours: HH:MM, open before close, unique weekdays 1-7', () => {
  expect(validateHours(HOURS)).toBeNull();
  expect(validateHours([])).toBeNull();
  expect(validateHours([{ weekday: 1, open_time: '20:00', close_time: '08:00' }])).toBe('close_before_open');
  expect(validateHours([{ weekday: 1, open_time: '08:00', close_time: '08:00' }])).toBe('close_before_open');
  expect(validateHours([{ weekday: 1, open_time: '8:00', close_time: '20:00' }])).toBe('invalid_time');
  expect(validateHours([{ weekday: 8, open_time: '08:00', close_time: '20:00' }])).toBe('invalid_weekday');
  expect(validateHours([
    { weekday: 1, open_time: '08:00', close_time: '20:00' },
    { weekday: 1, open_time: '09:00', close_time: '10:00' },
  ])).toBe('duplicate_weekday');
});

// ---- openWindows: the open stretches of a period (coverage counts only these minutes)
import { openWindows, openMinutesBetween } from '../../src/modules/devices/hours.js';

test('openWindows: clips to the period, skips closed weekdays, 24 h without hours', () => {
  // Fri 3 Nov 2026 is... use the Monday-Saturday HOURS above: Sunday (8 Nov) is closed
  const w = openWindows(HOURS, bkk(7, 12), bkk(9, 12)); // Sat 12:00 -> Mon 12:00
  expect(w).toEqual([
    { from: bkk(7, 12), to: bkk(7, 13) }, // Sat: 09-13 clipped at the start
    { from: bkk(9, 8), to: bkk(9, 12) }, // Sun closed; Mon 08-20 clipped at the end
  ]);
  expect(openMinutesBetween(HOURS, bkk(7, 12), bkk(9, 12))).toBe(60 + 240);
  expect(openWindows([], 1000, 5000)).toEqual([{ from: 1000, to: 5000 }]); // no hours = always open
  expect(openMinutesBetween([], 0, 3600_000)).toBe(60);
  expect(openMinutesBetween(HOURS, bkk(8, 0), bkk(8, 23))).toBe(0);
});
