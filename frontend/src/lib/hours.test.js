import { test, expect } from 'vitest';
import { toRows, fromRows, validateRows, copyToOpenDays, summarizeHours, DEFAULT_HOURS } from './hours.js';

const SAT = { weekday: 6, open_time: '09:00', close_time: '13:00' };

test('toRows gives 7 rows Monday..Sunday; missing days are closed', () => {
  const rows = toRows([...DEFAULT_HOURS, SAT]);
  expect(rows.map((r) => r.weekday)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(rows[5]).toEqual({ weekday: 6, open: true, open_time: '09:00', close_time: '13:00' });
  expect(rows[6]).toMatchObject({ weekday: 7, open: false });
  expect(toRows([]).every((r) => !r.open)).toBe(true);
});

test('fromRows keeps only open days and round-trips', () => {
  const hours = [...DEFAULT_HOURS, SAT];
  expect(fromRows(toRows(hours))).toEqual(hours);
});

test('validateRows: close must be after open, closed days are not checked', () => {
  const rows = toRows(DEFAULT_HOURS);
  rows[0] = { ...rows[0], close_time: '07:00' };
  rows[1] = { ...rows[1], close_time: '08:00' };
  rows[2] = { ...rows[2], open_time: '' };
  rows[6] = { ...rows[6], open: false, open_time: '20:00', close_time: '08:00' };
  expect(validateRows(rows)).toEqual({ 1: 'เวลาปิดต้องหลังเวลาเปิด', 2: 'เวลาปิดต้องหลังเวลาเปิด', 3: 'กรุณาใส่เวลาเปิดและเวลาปิด' });
});

test('copyToOpenDays copies one day to every open day only', () => {
  const rows = copyToOpenDays(toRows([...DEFAULT_HOURS, SAT]), 6);
  expect(rows.filter((r) => r.open).every((r) => r.open_time === '09:00' && r.close_time === '13:00')).toBe(true);
  expect(rows[6].open).toBe(false);
});

test('summarizeHours groups consecutive days', () => {
  expect(summarizeHours([...DEFAULT_HOURS, SAT])).toBe('จ.–ศ. 08:00–20:00 · ส. 09:00–13:00 · อา. ปิด');
  expect(summarizeHours([])).toBe('จ.–อา. ปิด');
});
