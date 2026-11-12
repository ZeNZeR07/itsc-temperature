import { test, expect } from 'vitest';
import {
  THAI_MONTHS, THAI_MONTHS_SHORT, toBuddhistYear, toGregorianYear, bkkYmd, todayYmd, addDaysYmd,
  dayStartMs, dayEndMs, parseYmd, toYmd, formatThaiDate, daysInMonth, monthGrid,
} from './thaiDate.js';

test('Buddhist <-> Gregorian year conversion is +/- 543', () => {
  expect(toBuddhistYear(2026)).toBe(2569);
  expect(toGregorianYear(2569)).toBe(2026);
  expect(toGregorianYear(toBuddhistYear(1999))).toBe(1999);
});

test('Thai month names: 12 long and 12 short', () => {
  expect(THAI_MONTHS).toHaveLength(12);
  expect(THAI_MONTHS_SHORT).toHaveLength(12);
  expect(THAI_MONTHS[10]).toBe('พฤศจิกายน');
  expect(THAI_MONTHS_SHORT[10]).toBe('พ.ย.');
  expect(THAI_MONTHS_SHORT[8]).toBe('ก.ย.');
});

test('formatThaiDate shows day, Thai month and B.E. year (11/09 can no longer be read as 11 Sep)', () => {
  expect(formatThaiDate('2026-11-09')).toBe('9 พ.ย. 2569');
  expect(formatThaiDate('2026-09-11')).toBe('11 ก.ย. 2569');
  expect(formatThaiDate('2026-01-01')).toBe('1 ม.ค. 2569');
  expect(formatThaiDate('')).toBe('');
  expect(formatThaiDate('garbage')).toBe('');
  expect(formatThaiDate(null)).toBe('');
});

test('parseYmd / toYmd round-trip and reject impossible dates', () => {
  expect(parseYmd('2026-11-09')).toEqual({ y: 2026, m: 11, d: 9 });
  expect(parseYmd('2026-02-30')).toBeNull();
  expect(parseYmd('2026-13-01')).toBeNull();
  expect(parseYmd('')).toBeNull();
  expect(toYmd(2026, 2, 5)).toBe('2026-02-05');
});

test('bkkYmd uses the Asia/Bangkok calendar day, not UTC', () => {
  expect(bkkYmd(Date.parse('2026-11-08T16:59:59Z'))).toBe('2026-11-08'); // 23:59:59 Bangkok
  expect(bkkYmd(Date.parse('2026-11-08T17:00:00Z'))).toBe('2026-11-09'); // 00:00 Bangkok
  expect(todayYmd(Date.parse('2026-12-31T20:00:00Z'))).toBe('2027-01-01');
});

test('dayStartMs / dayEndMs are the Asia/Bangkok day boundaries', () => {
  expect(dayStartMs('2026-11-09')).toBe(Date.parse('2026-11-08T17:00:00.000Z'));
  expect(dayEndMs('2026-11-09')).toBe(Date.parse('2026-11-09T16:59:59.999Z'));
  expect(dayEndMs('2026-11-09') + 1).toBe(dayStartMs('2026-11-10'));
  expect(Number.isNaN(dayStartMs(''))).toBe(true);
});

test('addDaysYmd crosses month and year ends', () => {
  expect(addDaysYmd('2026-11-30', 1)).toBe('2026-12-01');
  expect(addDaysYmd('2026-01-01', -1)).toBe('2025-12-31');
  expect(addDaysYmd('2026-03-01', -1)).toBe('2026-02-28');
  expect(addDaysYmd('2028-03-01', -1)).toBe('2028-02-29');
});

test('daysInMonth handles leap years', () => {
  expect(daysInMonth(2028, 2)).toBe(29);
  expect(daysInMonth(2026, 2)).toBe(28);
  expect(daysInMonth(2026, 11)).toBe(30);
});

test('monthGrid is Sunday-first, padded with nulls, one cell per day', () => {
  const g = monthGrid(2026, 11); // 1 Nov 2026 is a Sunday
  expect(g[0]).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(g.flat().filter(Boolean)).toHaveLength(30);
  const oct = monthGrid(2026, 10); // 1 Oct 2026 is a Thursday
  expect(oct[0]).toEqual([null, null, null, null, 1, 2, 3]);
  expect(g.every((w) => w.length === 7)).toBe(true);
});
