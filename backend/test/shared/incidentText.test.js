import { test, expect } from 'vitest';
import { typeTitle, stateLabel, actionLabel, formatDurationTh, offlineForText, STATE_LABEL, TYPE_TITLE } from '../../../shared/incidentText.js';

test('every incident type and state has a Thai label (no raw codes)', () => {
  expect(typeTitle('sensor_offline')).toBe('เซนเซอร์ไม่ส่งข้อมูล');
  expect(typeTitle('temp_out_of_range')).toBe('อุณหภูมินอกเกณฑ์');
  expect(stateLabel('auto_resolved')).toBe('กลับปกติเอง');
  expect(Object.values({ ...TYPE_TITLE, ...STATE_LABEL }).every((t) => !/[a-z_]{4,}/.test(t.replace(/Gateway/, '')))).toBe(true);
  expect(actionLabel('reopened')).toBe('หลุดอีกครั้ง');
  expect(typeTitle('something_new')).toBe('something_new'); // unknown codes pass through
});

test('formatDurationTh: seconds, minutes, hours, days', () => {
  expect(formatDurationTh(45)).toBe('45 วินาที');
  expect(formatDurationTh(240)).toBe('4 นาที');
  expect(formatDurationTh(3 * 3600 + 5 * 60)).toBe('3 ชม. 5 นาที');
  expect(formatDurationTh(2 * 3600)).toBe('2 ชม.');
  expect(formatDurationTh((152 * 60 + 42) * 60)).toBe('6 วัน 8 ชม.');
  expect(formatDurationTh(2 * 86400)).toBe('2 วัน');
  expect(formatDurationTh(0)).toBe('0 วินาที');
  expect(formatDurationTh(null)).toBeNull();
  expect(formatDurationTh(NaN)).toBeNull();
});

test('formatDurationTh rounds to whole minutes without producing "60 นาที"', () => {
  expect(formatDurationTh(3599)).toBe('1 ชม.');
  expect(formatDurationTh(86399)).toBe('1 วัน');
});

test('offlineForText has one wording', () => {
  expect(offlineForText(240)).toBe('ออฟไลน์มาแล้ว 4 นาที'); // still offline
  expect(offlineForText(240, { ended: true })).toBe('ออฟไลน์นาน 4 นาที'); // back online / closed
  expect(offlineForText(null, { ended: true })).toBeNull();
  expect(offlineForText(null)).toBeNull();
});

test('g4 offlineForText: a sensor that never reported has its own wording', () => {
  expect(offlineForText(3720, { never: true })).toBe('ยังไม่เคยส่งข้อมูลมาแล้ว 1 ชม. 2 นาที');
  expect(offlineForText(240, { never: true, ended: true })).toBe('ยังไม่เคยส่งข้อมูลนาน 4 นาที');
  expect(offlineForText(null, { never: true })).toBeNull();
});

test('g4b: a never-reported sensor incident has its own title (one helper for web + Telegram)', () => {
  expect(typeTitle('sensor_offline', { neverReported: true })).toBe('เซนเซอร์ยังไม่เคยส่งข้อมูล');
  expect(typeTitle('sensor_offline', { neverReported: false })).toBe('เซนเซอร์ไม่ส่งข้อมูล');
  expect(typeTitle('sensor_offline', {})).toBe('เซนเซอร์ไม่ส่งข้อมูล');
  expect(typeTitle('sensor_offline')).toBe('เซนเซอร์ไม่ส่งข้อมูล');
  expect(typeTitle('gateway_offline', { neverReported: true })).toBe('Gateway ขาดการเชื่อมต่อ'); // only sensors can be "never reported"
});

// ---- g7-telegram-wording part 1: ONE wording for the web and Telegram ----
import * as T from '../../../shared/incidentText.js';

test('g7 headings: exactly the approved wording (ร่างที่ 2)', () => {
  expect(T.typeTitle('temp_out_of_range', { direction: 'high' })).toBe('อุณหภูมิเกินเกณฑ์');
  expect(T.typeTitle('temp_out_of_range', { direction: 'low' })).toBe('อุณหภูมิต่ำกว่าเกณฑ์');
  expect(T.typeTitle('temp_out_of_range')).toBe('อุณหภูมินอกเกณฑ์'); // no direction known: the generic category
  expect(T.typeTitle('sensor_offline')).toBe('เซนเซอร์ไม่ส่งข้อมูล');
  expect(T.typeTitle('gateway_offline')).toBe('Gateway ขาดการเชื่อมต่อ');
  expect(T.typeTitle('low_battery')).toBe('แบตเตอรี่เซนเซอร์ใกล้หมด');
  expect(T.recoveredTitle('temp_out_of_range', { direction: 'high' })).toBe('อุณหภูมิกลับเข้าเกณฑ์แล้ว');
  expect(T.recoveredTitle('sensor_offline')).toBe('เซนเซอร์กลับมาส่งข้อมูลแล้ว');
  expect(T.recoveredTitle('sensor_offline', { neverReported: true })).toBe('เซนเซอร์เริ่มส่งข้อมูลแล้ว');
  expect(T.recoveredTitle('gateway_offline')).toBe('Gateway กลับมาเชื่อมต่อแล้ว');
  expect(T.recoveredTitle('low_battery')).toBe('แบตเตอรี่เซนเซอร์กลับมาปกติแล้ว');
  expect(T.technicianTitle('temp_out_of_range', { direction: 'high' })).toBe('แจ้งช่างแล้ว: อุณหภูมิเกินเกณฑ์');
  expect(T.FLAP_TITLE).toBe('สัญญาณไม่นิ่ง');
});

test('g7 direction: stored on new incidents, worked out from the limits for old ones', () => {
  expect(T.tempDirection({ detail: { direction: 'low' }, trigger_value: 30 }, { min: 18, max: 26 })).toBe('low');
  expect(T.tempDirection({ detail: null, trigger_value: 26.1 }, { min: 18, max: 26 })).toBe('high');
  expect(T.tempDirection({ detail: {}, trigger_value: 17.2 }, { min: 18, max: 26 })).toBe('low');
  expect(T.tempDirection({ detail: {}, trigger_value: 22 }, { min: 18, max: 26 })).toBeNull();
  expect(T.tempDirection({ detail: {}, trigger_value: null }, { min: 18, max: 26 })).toBeNull();
});

test('g7 Thai date/time: "21 พ.ย. 2569 12:33 น." (Bangkok, Buddhist year)', () => {
  const ms = Date.UTC(2026, 10, 21, 5, 33); // 12:33 Bangkok
  expect(T.formatThaiDateTimeTh(ms)).toBe('21 พ.ย. 2569 12:33 น.');
  expect(T.formatThaiTimeTh(ms)).toBe('12:33 น.');
  expect(T.formatThaiDateTh(ms)).toBe('21 พ.ย. 2569');
  expect(T.formatThaiTimeTh(Date.UTC(2026, 10, 21, 16, 5))).toBe('23:05 น.');
});

test('g7 duration over 60 minutes reads "X ชม. Y นาที"', () => {
  expect(T.formatDurationTh(61 * 60)).toBe('1 ชม. 1 นาที');
  expect(T.formatDurationTh(135 * 60)).toBe('2 ชม. 15 นาที');
});

test('g7 limits + range text + over-range line', () => {
  expect(T.rangeText(18, 26)).toBe('เกณฑ์ 18.0–26.0 °C');
  expect(T.tempWithRange(26.14, { min: 18, max: 26 })).toBe('26.1 °C (เกณฑ์ 18.0–26.0 °C)');
  expect(T.tempWithRange(26.14, null)).toBe('26.1 °C');
  const opened = Date.UTC(2026, 10, 21, 5, 33);
  const closed = Date.UTC(2026, 10, 21, 5, 56);
  expect(T.OVER_LABEL.high).toBe('เกินเกณฑ์นาน');
  expect(T.OVER_LABEL.low).toBe('ต่ำกว่าเกณฑ์นาน');
  expect(T.overRangeText({ direction: 'high', openedAt: opened, closedAt: closed, peak: { max: 26.4, min: 25.9 } })).toBe('23 นาที (12:33–12:56 น.) · สูงสุด 26.4 °C');
  expect(T.overRangeText({ direction: 'low', openedAt: opened, closedAt: closed, peak: { max: 19, min: 16.8 } })).toBe('23 นาที (12:33–12:56 น.) · ต่ำสุด 16.8 °C');
  expect(T.overRangeText({ direction: 'high', openedAt: opened, closedAt: closed, peak: null })).toBe('23 นาที (12:33–12:56 น.)');
  // two days: the dates are shown so "23:50–00:10" cannot be misread
  expect(T.overRangeText({ direction: 'high', openedAt: Date.UTC(2026, 10, 21, 16, 50), closedAt: Date.UTC(2026, 10, 21, 17, 10), peak: null }))
    .toBe('20 นาที (21 พ.ย. 23:50 – 22 พ.ย. 00:10 น.)');
  expect(T.timeSpanText(opened, closed)).toBe('12:33–12:56 น.');
});
