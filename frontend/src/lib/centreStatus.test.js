import { test, expect } from 'vitest';
import { centreStatus } from './centreStatus.js';

const NOW = 1_800_000_000_000;
const s = (over) => ({ sensorId: 1, online: true, inRange: true, ts: NOW - 1000, ...over });

test('no sensors → no status', () => {
  expect(centreStatus([], NOW)).toBeNull();
  expect(centreStatus(null, NOW)).toBeNull();
});

test('everything fine → ศูนย์ปกติ (ok)', () => {
  expect(centreStatus([s({}), s({ sensorId: 2 })], NOW)).toMatchObject({ tone: 'ok', text: 'ศูนย์ปกติ', problems: false });
});

test('open incidents: never "ศูนย์ปกติ" while some are still open (yellow, counted)', () => {
  const fine = [s({}), s({ sensorId: 2 })];
  expect(centreStatus(fine, NOW, 3)).toMatchObject({ tone: 'warning', text: 'เหตุการณ์ยังไม่ปิด 3 รายการ', problems: true });
  expect(centreStatus(fine, NOW, 0)).toMatchObject({ tone: 'ok', text: 'ศูนย์ปกติ' });
  // incidents not loaded yet: say nothing rather than a premature all-clear
  expect(centreStatus(fine, NOW, null)).toBeNull();
  // a sensor problem already says it; the incident count is the KPI card's job
  expect(centreStatus([s({ inRange: false })], NOW, 3)).toMatchObject({ tone: 'danger', text: '1 เซนเซอร์นอกเกณฑ์' });
  // no sensors but open incidents (e.g. an offline gateway)
  expect(centreStatus([], NOW, 2)).toMatchObject({ tone: 'warning', text: 'เหตุการณ์ยังไม่ปิด 2 รายการ' });
});

test('worst first: out of range, then offline', () => {
  const list = [s({}), s({ sensorId: 2, inRange: false }), s({ sensorId: 3, online: false })];
  expect(centreStatus(list, NOW)).toMatchObject({ tone: 'danger', text: '1 เซนเซอร์นอกเกณฑ์ · 1 เซนเซอร์ออฟไลน์', problems: true });
});

test('only offline sensors (some online) → counted, grey tone', () => {
  const list = [s({}), s({ sensorId: 2, online: false }), s({ sensorId: 3, online: false })];
  expect(centreStatus(list, NOW)).toMatchObject({ tone: 'offline', text: '2 เซนเซอร์ออฟไลน์' });
});

test('every sensor offline → says how old the data is (days)', () => {
  const six = NOW - (6 * 86400 + 8 * 3600) * 1000;
  const list = [s({ online: false, ts: six }), s({ sensorId: 2, online: false, ts: six - 5000 })];
  expect(centreStatus(list, NOW)).toMatchObject({ tone: 'offline', text: 'ทุกเซนเซอร์ออฟไลน์ · ข้อมูลเก่า 6 วัน' });
});

test('every sensor offline, data a few minutes old → same duration wording as elsewhere', () => {
  const list = [s({ online: false, ts: NOW - 4 * 60_000 })];
  expect(centreStatus(list, NOW).text).toBe('1 เซนเซอร์ออฟไลน์ · ข้อมูลเก่า 4 นาที');
});

test('sensors that never sent data', () => {
  expect(centreStatus([s({ online: false, ts: null })], NOW).text).toBe('1 เซนเซอร์ออฟไลน์ · ยังไม่เคยได้รับข้อมูล');
});

test('g4: sensors that never sent data are counted apart from offline ones (light grey, no "ออฟไลน์")', () => {
  const fresh = (over) => s({ online: false, neverReported: true, ts: null, ...over });
  expect(centreStatus([s({}), fresh({ sensorId: 2 })], NOW)).toMatchObject({ tone: 'never', text: '1 เซนเซอร์ยังไม่เคยส่งข้อมูล', problems: false });
  expect(centreStatus([s({}), fresh({ sensorId: 2 })], NOW, 1)).toMatchObject({ tone: 'never', problems: true });
  const mixed = centreStatus([s({ sensorId: 1, online: false, ts: NOW - 60_000 }), s({}), fresh({ sensorId: 3 })], NOW);
  expect(mixed).toMatchObject({ tone: 'offline', text: '1 เซนเซอร์ออฟไลน์ · 1 เซนเซอร์ยังไม่เคยส่งข้อมูล', problems: true });
  expect(centreStatus([fresh({}), fresh({ sensorId: 2 })], NOW).text).toBe('2 เซนเซอร์ยังไม่เคยส่งข้อมูล');
});
