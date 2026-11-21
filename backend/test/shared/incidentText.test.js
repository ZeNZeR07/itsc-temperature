import { test, expect } from 'vitest';
import { typeTitle, stateLabel, actionLabel, formatDurationTh, offlineForText, STATE_LABEL, TYPE_TITLE } from '../../../shared/incidentText.js';

test('every incident type and state has a Thai label (no raw codes)', () => {
  expect(typeTitle('sensor_offline')).toBe('เซนเซอร์หยุดส่งข้อมูล');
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
  expect(typeTitle('sensor_offline', { neverReported: false })).toBe('เซนเซอร์หยุดส่งข้อมูล');
  expect(typeTitle('sensor_offline', {})).toBe('เซนเซอร์หยุดส่งข้อมูล');
  expect(typeTitle('sensor_offline')).toBe('เซนเซอร์หยุดส่งข้อมูล');
  expect(typeTitle('gateway_offline', { neverReported: true })).toBe('Gateway ออฟไลน์'); // only sensors can be "never reported"
});

test('g1 part 4: recoveredValueText says what the value is NOW and what it was at opening', async () => {
  const { recoveredValueText, valueText } = await import('../../../shared/incidentText.js');
  expect(valueText('temp_out_of_range', 25.84)).toBe('25.8 °C');
  expect(valueText('low_battery', 96.4)).toBe('96 %');
  expect(valueText('temp_out_of_range', null)).toBeNull();
  expect(recoveredValueText('temp_out_of_range', { triggerValue: 26.14, clearValue: 25.83 })).toBe('ค่าตอนกลับสู่ปกติ: 25.8 °C (ตอนเปิด 26.1 °C)');
  expect(recoveredValueText('low_battery', { triggerValue: 15, clearValue: 96 })).toBe('ค่าตอนกลับสู่ปกติ: 96 % (ตอนเปิด 15 %)');
  expect(recoveredValueText('temp_out_of_range', { triggerValue: 26.14, clearValue: undefined })).toBe('ค่าตอนเปิด: 26.1 °C');
  expect(recoveredValueText('temp_out_of_range', { triggerValue: null, clearValue: null })).toBeNull();
  // the page shows the label as the box title and the body under it: both come from the same helper
  const { recoveredValueBody, RECOVERED_LABEL } = await import('../../../shared/incidentText.js');
  expect(RECOVERED_LABEL).toBe('ค่าตอนกลับสู่ปกติ');
  expect(recoveredValueBody('temp_out_of_range', { triggerValue: 26.14, clearValue: 25.83 })).toBe('25.8 °C (ตอนเปิด 26.1 °C)');
  expect(recoveredValueBody('temp_out_of_range', { triggerValue: 26.14, clearValue: null })).toBeNull();
});
