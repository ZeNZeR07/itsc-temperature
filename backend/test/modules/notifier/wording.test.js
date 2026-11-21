import { test, expect } from 'vitest';
import { formatIncidentMessage, formatFlapSummary } from '../../../src/modules/notifier/format.js';

// g7-telegram-wording part 1: the approved "ร่างที่ 2" texts, one example of every message type, exactly as the bot sends them.
const BASE = 'http://192.168.137.1:5173';
const opts = { baseUrl: BASE, timezone: 'Asia/Bangkok', bounds: { min: 18, max: 26 } };
const at = (h, m, d = 21) => Date.UTC(2026, 10, d, h - 7, m); // Bangkok clock time on 21 พ.ย. 2026
const sensor = { name: 'LYWSD034167e1(ฝั่งประตูเล็ก)', roomName: 'ITSC Corner Co-Working' };
const lines = (t) => t.split('\n');

test('temperature above the limit (opened)', () => {
  const inc = { id: 45, type: 'temp_out_of_range', target_kind: 'sensor', trigger_value: 26.14, opened_at: at(12, 33), detail: { direction: 'high' } };
  expect(lines(formatIncidentMessage(inc, sensor, 'opened', opts))).toEqual([
    '🔴 อุณหภูมิเกินเกณฑ์',
    'ศูนย์: ITSC Corner Co-Working',
    'เซนเซอร์: LYWSD034167e1(ฝั่งประตูเล็ก)',
    'อุณหภูมิ: 26.1 °C (เกณฑ์ 18.0–26.0 °C)',
    'เริ่ม: 21 พ.ย. 2569 12:33 น.',
    `ดูรายละเอียด: ${BASE}/incidents/45`,
  ]);
});

test('temperature below the limit (opened)', () => {
  const inc = { id: 46, type: 'temp_out_of_range', target_kind: 'sensor', trigger_value: 17.24, opened_at: at(7, 5), detail: { direction: 'low' } };
  expect(lines(formatIncidentMessage(inc, sensor, 'opened', opts))).toEqual([
    '🔵 อุณหภูมิต่ำกว่าเกณฑ์',
    'ศูนย์: ITSC Corner Co-Working',
    'เซนเซอร์: LYWSD034167e1(ฝั่งประตูเล็ก)',
    'อุณหภูมิ: 17.2 °C (เกณฑ์ 18.0–26.0 °C)',
    'เริ่ม: 21 พ.ย. 2569 07:05 น.',
    `ดูรายละเอียด: ${BASE}/incidents/46`,
  ]);
});

test('temperature back in range: value now, how long it was over, the peak', () => {
  const inc = {
    id: 45, type: 'temp_out_of_range', target_kind: 'sensor', trigger_value: 26.14, opened_at: at(12, 33), closed_at: at(12, 56),
    detail: { direction: 'high', clearValue: 25.96 }, peak: { max: 26.43, min: 25.9 },
  };
  expect(lines(formatIncidentMessage(inc, sensor, 'recovered', opts))).toEqual([
    '🟢 อุณหภูมิกลับเข้าเกณฑ์แล้ว',
    'ศูนย์: ITSC Corner Co-Working',
    'เซนเซอร์: LYWSD034167e1(ฝั่งประตูเล็ก)',
    'อุณหภูมิตอนนี้: 26.0 °C (เกณฑ์ 18.0–26.0 °C)',
    'เกินเกณฑ์นาน: 23 นาที (12:33–12:56 น.) · สูงสุด 26.4 °C',
    `ดูรายละเอียด: ${BASE}/incidents/45`,
  ]);
  const low = { ...inc, detail: { direction: 'low', clearValue: 18.2 }, peak: { max: 18.2, min: 16.84 } };
  expect(lines(formatIncidentMessage(low, sensor, 'recovered', opts))).toContain('ต่ำกว่าเกณฑ์นาน: 23 นาที (12:33–12:56 น.) · ต่ำสุด 16.8 °C');
});

test('a long temperature incident reads "X ชม. Y นาที"', () => {
  const inc = {
    id: 47, type: 'temp_out_of_range', target_kind: 'sensor', trigger_value: 27, opened_at: at(9, 0), closed_at: at(11, 15),
    detail: { direction: 'high', clearValue: 25.5 }, peak: { max: 28.1 },
  };
  expect(formatIncidentMessage(inc, sensor, 'recovered', opts)).toContain('เกินเกณฑ์นาน: 2 ชม. 15 นาที (09:00–11:15 น.) · สูงสุด 28.1 °C');
});

test('sensor silent (opened) and back', () => {
  const inc = { id: 50, type: 'sensor_offline', target_kind: 'sensor', trigger_value: 240, opened_at: at(8, 44), detail: { offlineSince: at(8, 40) } };
  expect(lines(formatIncidentMessage(inc, sensor, 'opened', { ...opts, now: at(8, 44) }))).toEqual([
    '🔴 เซนเซอร์ไม่ส่งข้อมูล',
    'ศูนย์: ITSC Corner Co-Working',
    'เซนเซอร์: LYWSD034167e1(ฝั่งประตูเล็ก)',
    'ไม่ได้รับข้อมูลมา: 4 นาที (ค่าล่าสุด 08:40 น.)',
    'ควรตรวจ: ถ่านเซนเซอร์ หรือเซนเซอร์อยู่ไกล gateway เกินไป',
    `ดูรายละเอียด: ${BASE}/incidents/50`,
  ]);
  const back = { ...inc, closed_at: at(8, 45) };
  expect(lines(formatIncidentMessage(back, sensor, 'recovered', opts))).toEqual([
    '🟢 เซนเซอร์กลับมาส่งข้อมูลแล้ว',
    'ศูนย์: ITSC Corner Co-Working',
    'เซนเซอร์: LYWSD034167e1(ฝั่งประตูเล็ก)',
    'ขาดหายไป: 5 นาที (08:40–08:45 น.)',
    `ดูรายละเอียด: ${BASE}/incidents/50`,
  ]);
});

test('a sensor that never reported keeps its own wording', () => {
  const inc = { id: 51, type: 'sensor_offline', target_kind: 'sensor', trigger_value: 1200, opened_at: at(9, 20), detail: { offlineSince: at(9, 0), neverReported: true } };
  const t = formatIncidentMessage(inc, sensor, 'opened', { ...opts, now: at(9, 20) });
  expect(lines(t)[0]).toBe('🔴 เซนเซอร์ยังไม่เคยส่งข้อมูล');
  expect(t).toContain('ยังไม่เคยส่งข้อมูลมา: 20 นาที (นับจาก 09:00 น.)');
  const back = formatIncidentMessage({ ...inc, closed_at: at(9, 24) }, sensor, 'recovered', opts);
  expect(lines(back)[0]).toBe('🟢 เซนเซอร์เริ่มส่งข้อมูลแล้ว');
  expect(back).toContain('ใช้เวลา: 24 นาที (09:00–09:24 น.)');
});

test('gateway down (with impact) and back', () => {
  const gw = { name: 'ITSC_Co-Working', topic: 'Co-Working', impact: { sensors: 3, rooms: ['ITSC Corner Co-Working'] } };
  const inc = { id: 60, type: 'gateway_offline', target_kind: 'gateway', trigger_value: 120, opened_at: at(8, 42), detail: { offlineSince: at(8, 40) } };
  expect(lines(formatIncidentMessage(inc, gw, 'opened', { ...opts, now: at(8, 42) }))).toEqual([
    '🔴 Gateway ขาดการเชื่อมต่อ',
    'Gateway: ITSC_Co-Working (Co-Working)',
    'ผลกระทบ: เซนเซอร์ 3 ตัวในศูนย์ ITSC Corner Co-Working จะไม่มีข้อมูลจนกว่า gateway กลับมา',
    'ไม่ได้รับสัญญาณมา: 2 นาที (ล่าสุด 08:40 น.)',
    'ควรตรวจ: ปลั๊กไฟของ gateway และ Wi-Fi/hotspot ของเครื่อง server',
    `ดูรายละเอียด: ${BASE}/incidents/60`,
  ]);
  expect(lines(formatIncidentMessage({ ...inc, closed_at: at(8, 44) }, gw, 'recovered', opts))).toEqual([
    '🟢 Gateway กลับมาเชื่อมต่อแล้ว',
    'Gateway: ITSC_Co-Working (Co-Working)',
    'ขาดไป: 4 นาที (08:40–08:44 น.)',
    `ดูรายละเอียด: ${BASE}/incidents/60`,
  ]);
  // several centres / none: the impact line still reads right
  const two = { ...gw, impact: { sensors: 5, rooms: ['A', 'B'] } };
  expect(formatIncidentMessage(inc, two, 'opened', opts)).toContain('ผลกระทบ: เซนเซอร์ 5 ตัวใน 2 ศูนย์ (A, B) จะไม่มีข้อมูลจนกว่า gateway กลับมา');
  expect(formatIncidentMessage(inc, { ...gw, impact: { sensors: 0, rooms: [] } }, 'opened', opts)).not.toContain('ผลกระทบ');
});

test('low battery', () => {
  const inc = { id: 70, type: 'low_battery', target_kind: 'sensor', trigger_value: 17.6, opened_at: at(10, 0), detail: {} };
  expect(lines(formatIncidentMessage(inc, sensor, 'opened', opts))).toEqual([
    '🔋 แบตเตอรี่เซนเซอร์ใกล้หมด',
    'ศูนย์: ITSC Corner Co-Working',
    'เซนเซอร์: LYWSD034167e1(ฝั่งประตูเล็ก)',
    'แบตเหลือ: 18%',
    'ควรตรวจ: เปลี่ยนถ่าน (CR2032)',
    `ดูรายละเอียด: ${BASE}/incidents/70`,
  ]);
  const back = formatIncidentMessage({ ...inc, closed_at: at(11, 0), detail: { clearValue: 96 } }, sensor, 'recovered', opts);
  expect(lines(back)[0]).toBe('🟢 แบตเตอรี่เซนเซอร์กลับมาปกติแล้ว');
  expect(back).toContain('แบตเตอรี่ตอนนี้: 96%');
});

test('technician requested: who, note, where', () => {
  const inc = { id: 45, type: 'temp_out_of_range', target_kind: 'sensor', trigger_value: 26.14, opened_at: at(12, 33), detail: { direction: 'high' } };
  expect(lines(formatIncidentMessage(inc, sensor, 'technician_requested', { ...opts, by: 'พี่นุ่น', note: 'โทรหาช่างแอร์แล้ว', now: at(12, 40) }))).toEqual([
    '🛠 แจ้งช่างแล้ว: อุณหภูมิเกินเกณฑ์',
    'ศูนย์: ITSC Corner Co-Working',
    'เซนเซอร์: LYWSD034167e1(ฝั่งประตูเล็ก)',
    'อุณหภูมิ: 26.1 °C (เกณฑ์ 18.0–26.0 °C)',
    'เริ่ม: 21 พ.ย. 2569 12:33 น.',
    'โดย: พี่นุ่น',
    'หมายเหตุ: โทรหาช่างแอร์แล้ว',
    `ดูรายละเอียด: ${BASE}/incidents/45`,
  ]);
  // no name / note: the lines are left out, never "โดย: null"
  expect(formatIncidentMessage(inc, sensor, 'technician_requested', opts)).not.toMatch(/โดย|หมายเหตุ/);
});

test('reminder and reopened keep a short marker after the heading', () => {
  const inc = { id: 45, type: 'temp_out_of_range', target_kind: 'sensor', trigger_value: 26.14, opened_at: at(12, 33), detail: { direction: 'high' } };
  expect(lines(formatIncidentMessage(inc, sensor, 'reminder', opts))[0]).toBe('🔁 อุณหภูมิเกินเกณฑ์ (ยังไม่แก้ไข)');
  const off = { id: 50, type: 'sensor_offline', target_kind: 'sensor', trigger_value: 60, opened_at: at(8, 44), detail: { offlineSince: at(8, 43) } };
  expect(lines(formatIncidentMessage(off, sensor, 'reopened', { ...opts, now: at(8, 50) }))[0]).toBe('🔴 เซนเซอร์ไม่ส่งข้อมูล (หลุดอีกครั้ง)');
});

test('AC rules: same style, estimate with ~, no confidence, a "ควรตรวจ" line', () => {
  const inc = { id: 80, type: 'ac_zone_hotter', target_kind: 'ac_zone', trigger_value: 28.04, opened_at: at(13, 0), detail: { codes: 'AC-2–AC-3', confidence: 0.7 } };
  const t = formatIncidentMessage(inc, { name: 'AC-2', roomName: 'R' }, 'opened', opts);
  expect(lines(t)).toEqual([
    '🔴 โซนแอร์ร้อนกว่าโซนอื่น',
    'ศูนย์: R',
    'โซนแอร์: AC-2–AC-3',
    'ค่าประมาณ: ~28.0 °C (จากเซนเซอร์ใกล้เคียง)',
    'เริ่ม: 21 พ.ย. 2569 13:00 น.',
    'ควรตรวจ: ล้างแผ่นกรองแอร์ หรือแจ้งช่างแอร์',
    `ดูรายละเอียด: ${BASE}/incidents/80`,
  ]);
  expect(t).not.toMatch(/%|ความมั่นใจ|confidence/i);
  expect(formatIncidentMessage({ ...inc, trigger_value: null }, { name: 'AC-2', roomName: 'R' }, 'opened', opts)).toContain('ค่าประมาณ: ~ ข้อมูลไม่พอ');
  const back = formatIncidentMessage({ ...inc, closed_at: at(14, 5) }, { name: 'AC-2', roomName: 'R' }, 'recovered', opts);
  expect(lines(back)[0]).toBe('🟢 โซนแอร์ร้อนกว่าโซนอื่น — กลับสู่ปกติแล้ว');
  expect(back).toContain('ผิดปกตินาน: 1 ชม. 5 นาที (13:00–14:05 น.)');
});

test('flap summary is "สัญญาณไม่นิ่ง" (sensor and gateway)', () => {
  const inc = { id: 50, type: 'sensor_offline', target_kind: 'sensor', opened_at: at(8, 44), detail: {} };
  expect(lines(formatFlapSummary(inc, sensor, { count: 3, windowMin: 10, online: true }, { baseUrl: BASE }))).toEqual([
    '⚠️ สัญญาณไม่นิ่ง',
    'ศูนย์: ITSC Corner Co-Working',
    'เซนเซอร์: LYWSD034167e1(ฝั่งประตูเล็ก)',
    'หลุดแล้วกลับมา: 3 ครั้งใน 10 นาที',
    'ตอนนี้: เชื่อมต่อได้แล้ว',
    `ดูรายละเอียด: ${BASE}/incidents/50`,
  ]);
  const gw = { id: 60, type: 'gateway_offline', target_kind: 'gateway', opened_at: at(8, 44), detail: {} };
  const t = formatFlapSummary(gw, { name: 'ITSC_Co-Working', topic: 'Co-Working' }, { count: 2, windowMin: 10, online: false }, { baseUrl: BASE });
  expect(lines(t)).toEqual([
    '⚠️ สัญญาณไม่นิ่ง',
    'Gateway: ITSC_Co-Working (Co-Working)',
    'หลุดแล้วกลับมา: 2 ครั้งใน 10 นาที',
    'ตอนนี้: ยังหลุดอยู่',
    `ดูรายละเอียด: ${BASE}/incidents/60`,
  ]);
});

test('no message has the old "สถานะ:" line, the old dd/mm/yyyy date or the old headings', () => {
  const inc = { id: 1, type: 'temp_out_of_range', target_kind: 'sensor', trigger_value: 26.1, opened_at: at(12, 33), detail: { direction: 'high' } };
  for (const kind of ['opened', 'reopened', 'reminder', 'technician_requested']) {
    const t = formatIncidentMessage(inc, sensor, kind, opts);
    expect(t).not.toMatch(/สถานะ:|\d+\/\d+\/25\d\d|นอกเกณฑ์|ค่า: /);
  }
});

// review fix: the technician message of an offline incident counts the silence up to NOW (like the reminder), not up to the opening
test('technician message of an offline sensor/gateway counts the outage until now', () => {
  const inc = { id: 50, type: 'sensor_offline', target_kind: 'sensor', trigger_value: 240, opened_at: at(8, 44), detail: { offlineSince: at(8, 40) } };
  const t = formatIncidentMessage(inc, sensor, 'technician_requested', { ...opts, now: at(9, 0), by: 'พี่นุ่น' });
  expect(lines(t)).toContain('ไม่ได้รับข้อมูลมา: 20 นาที (ค่าล่าสุด 08:40 น.)');
  expect(t).not.toContain('4 นาที');
  // an incident from before the outage start was recorded: silence at opening + time since
  const old = { id: 50, type: 'sensor_offline', target_kind: 'sensor', trigger_value: 240, opened_at: at(8, 44), detail: {} };
  expect(formatIncidentMessage(old, sensor, 'technician_requested', { ...opts, now: at(9, 0) })).toContain('ไม่ได้รับข้อมูลมา: 20 นาที');
  const gw = { id: 60, type: 'gateway_offline', target_kind: 'gateway', trigger_value: 120, opened_at: at(8, 42), detail: { offlineSince: at(8, 40) } };
  expect(formatIncidentMessage(gw, { name: 'GW', topic: 'GW' }, 'technician_requested', { ...opts, now: at(8, 50) })).toContain('ไม่ได้รับสัญญาณมา: 10 นาที (ล่าสุด 08:40 น.)');
});
