import { test, expect } from 'vitest';
import { buildPinCards } from './pinCards.js';

const acs = [
  { id: 2, code: 'AC-2', name: 'แอร์ 2', x_m: 9, y_m: 3, est_temp: 30.1, enough: true },
  { id: 1, code: 'AC-1', name: 'แอร์ 1', x_m: 3, y_m: 3, est_temp: 24.2, enough: true },
  { id: 3, code: 'AC-3', name: 'แอร์ 3', x_m: 15, y_m: 3, est_temp: null },
  { id: 4, code: 'AC-4', name: 'แอร์ 4', x_m: 20, y_m: 3, est_temp: 24, enough: false },
];
const sensors = [
  { sensorId: 1, name: 'โต๊ะกลาง', x_m: 6, y_m: 3, temp: 27.1, online: true, inRange: false },
  { sensorId: 2, name: 'ประตู', x_m: 12, y_m: 3, temp: 24, online: true, inRange: true },
  { sensorId: 3, name: 'ออฟ', x_m: 1, y_m: 3, temp: null, online: false, inRange: null },
  { sensorId: 4, name: 'ไม่มีพิกัด', x_m: null, y_m: null, temp: 24, online: true, inRange: true },
];

test('mixes sensors and ACs, sorted left → right, skipping sensors without coordinates', () => {
  const cards = buildPinCards({ acUnits: acs, sensors, tMin: 18, tMax: 26 });
  expect(cards.map((c) => c.key)).toEqual(['sensor-3', 'ac-1', 'sensor-1', 'ac-2', 'sensor-2', 'ac-3', 'ac-4']);
});

test('sensor card: measured value without ~, status from range / online', () => {
  const cards = buildPinCards({ acUnits: [], sensors, tMin: 18, tMax: 26 });
  const by = Object.fromEntries(cards.map((c) => [c.key, c]));
  expect(by['sensor-1']).toMatchObject({ kind: 'sensor', id: 1, title: 'โต๊ะกลาง', value: '27.1 °C', status: 'นอกเกณฑ์', tone: 'bad' });
  expect(by['sensor-2']).toMatchObject({ value: '24.0 °C', status: 'ในเกณฑ์', tone: 'ok' });
  expect(by['sensor-3']).toMatchObject({ value: 'ออฟไลน์', status: 'ออฟไลน์', tone: 'off' });
  expect(by['sensor-1'].value).not.toContain('~');
});

test('AC card: estimate with ~, never a % figure; range uses tMin/tMax passed in', () => {
  const cards = buildPinCards({ acUnits: acs, sensors: [], tMin: 18, tMax: 26 });
  const by = Object.fromEntries(cards.map((c) => [c.key, c]));
  expect(by['ac-1']).toMatchObject({ kind: 'ac', id: 1, title: 'AC-1', subtitle: 'แอร์ 1', value: '~24.2 °C', status: 'ในเกณฑ์ (ค่าประมาณ)', tone: 'ok' });
  expect(by['ac-2']).toMatchObject({ value: '~30.1 °C', status: 'นอกเกณฑ์ (ค่าประมาณ)', tone: 'bad' });
  expect(by['ac-3']).toMatchObject({ value: '~ ข้อมูลไม่พอ', status: null, tone: 'off' });
  expect(by['ac-4']).toMatchObject({ value: '~ ข้อมูลไม่พอ', status: 'ข้อมูลไม่พอ', tone: 'off' });
  for (const c of cards) expect(`${c.value}${c.status}`).not.toMatch(/%/);
  // thresholds come from settings, not hardcoded
  const wide = buildPinCards({ acUnits: acs, sensors: [], tMin: 10, tMax: 40 });
  expect(wide.find((c) => c.key === 'ac-2').tone).toBe('ok');
});

test('an AC without an estimate: the value stays short and the reason is its own field (so the row never squeezes the name); draft items are tagged', () => {
  const cards = buildPinCards({ acUnits: [{ ...acs[2], draft: true }], sensors: [], tMin: 18, tMax: 26, noDataReason: 'ห้องนี้ยังไม่มีเซนเซอร์' });
  expect(cards[0].value).toBe('~ ข้อมูลไม่พอ');
  expect(cards[0].reason).toBe('ห้องนี้ยังไม่มีเซนเซอร์');
  expect(cards[0].status).toBeNull(); // no second "ไม่มีข้อมูล" under the value
  expect(cards[0].draft).toBe(true);
  const plain = buildPinCards({ acUnits: [acs[2]], sensors: [], tMin: 18, tMax: 26 });
  expect(plain[0]).toMatchObject({ value: '~ ข้อมูลไม่พอ', reason: null, status: null });
});

test('AC cards carry the kind text (ฝังเพดาน by default, ติดผนัง with the height); sensor cards have none', () => {
  const cards = buildPinCards({
    acUnits: [{ id: 1, code: 'AC-1', x_m: 3, y_m: 3, est_temp: 24 }, { id: 5, code: 'AC-W', x_m: 0, y_m: 3, kind: 'wall', mount_height_m: 2.2, est_temp: 24 }],
    sensors, tMin: 18, tMax: 26,
  });
  expect(cards.find((c) => c.key === 'ac-1').kindText).toBe('ชนิด: ฝังเพดาน');
  expect(cards.find((c) => c.key === 'ac-5').kindText).toBe('ชนิด: ติดผนัง · สูงจากพื้น 2.20 ม.');
  expect(cards.find((c) => c.key === 'sensor-1').kindText).toBeNull();
});

test('a switched-off sensor keeps its place as a grey "ปิดใช้" card (no value)', () => {
  const cards = buildPinCards({ acUnits: [], sensors: [{ sensorId: 9, name: 'ซ่อมอยู่', state: 'disabled', x_m: 4, y_m: 3, temp: null, online: false, inRange: null }], tMin: 18, tMax: 26 });
  expect(cards).toEqual([expect.objectContaining({ key: 'sensor-9', value: 'ปิดใช้', status: 'ปิดใช้', tone: 'off' })]);
});

test('g4: a never-reported sensor says ยังไม่เคยส่งข้อมูล (grey), not ออฟไลน์', () => {
  const cards = buildPinCards({ acUnits: [], sensors: [{ sensorId: 9, name: 'ใหม่', x_m: 2, y_m: 2, temp: null, online: false, neverReported: true, inRange: null }], tMin: 18, tMax: 26 });
  expect(cards[0]).toMatchObject({ value: 'ยังไม่เคยส่งข้อมูล', status: 'ยังไม่เคยส่งข้อมูล', tone: 'off' });
});
