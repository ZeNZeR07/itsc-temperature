import { test, expect } from 'vitest';
import { ACTION_LABEL, flapCount, lastReopenedAt, formatTriggerValue, incidentValueText, offlineFactOf, gatewayImpactFact, checkHintOf, stateTone, targetName, nextStep } from './incidents.js';

test('formatTriggerValue uses the unit of the rule, not always °C', () => {
  expect(formatTriggerValue('temp_out_of_range', 27.44)).toBe('27.4 °C');
  expect(formatTriggerValue('low_battery', 15)).toBe('15%');
  expect(formatTriggerValue('sensor_offline', 240)).toBe('ออฟไลน์มาแล้ว 4 นาที');
  expect(formatTriggerValue('gateway_offline', 45)).toBe('ออฟไลน์มาแล้ว 45 วินาที');
  expect(formatTriggerValue('ac_zone_hotter', 1.83)).toBe('~1.8 °C');
  expect(formatTriggerValue('ac_baseline_dev', 26.04)).toBe('~26.0 °C');
  expect(formatTriggerValue('ac_slow_cooldown', 27.5)).toBe('~27.5 °C');
  expect(formatTriggerValue('low_battery', null)).toBe('-');
});

test('stateTone: open is danger, technician is warning, closed states are ok', () => {
  expect(stateTone('open')).toBe('danger');
  expect(stateTone('technician_requested')).toBe('warning');
  expect(stateTone('auto_resolved')).toBe('ok');
  expect(stateTone('resolved')).toBe('ok');
  expect(stateTone('weird')).toBe('neutral');
});

test('targetName falls back to AC codes for zone incidents', () => {
  expect(targetName({ target: { name: 'โต๊ะกลาง' } })).toBe('โต๊ะกลาง');
  expect(targetName({ target_kind: 'ac_zone', target: null, detail: { codes: 'AC-1, AC-2' } })).toBe('AC-1, AC-2');
  expect(targetName({ target: null })).toBe('-');
});

test('nextStep explains what staff should do in every state', () => {
  for (const s of ['open', 'technician_requested', 'auto_resolved', 'resolved']) {
    expect(nextStep(s).length).toBeGreaterThan(10);
  }
  expect(nextStep('technician_requested')).toContain('ซ่อมแล้ว');
});

test('nextStep tells viewers who acts, not which button to press', () => {
  expect(nextStep('technician_requested', 'viewer')).not.toMatch(/กด/);
  expect(nextStep('open', 'viewer')).toMatch(/เจ้าหน้าที่/);
  expect(nextStep('technician_requested', 'staff')).toMatch(/กด “ซ่อมแล้ว”/);
  expect(nextStep('resolved', 'viewer')).toMatch(/ปิดเหตุการณ์แล้ว/);
});

// ---- t21-flap-protection ----
test('offline incidents say what the Telegram message says (from detail.offlineSince), not "ค่า: 0 วินาที"', () => {
  const T0 = 1_000_000_000;
  const active = { type: 'gateway_offline', state: 'open', opened_at: T0, closed_at: null, trigger_value: 120, detail: { offlineSince: T0 - 120000 } };
  expect(offlineFactOf(active, T0 + 60000)).toMatchObject({ label: 'ไม่ได้รับสัญญาณมา', value: expect.stringMatching(/^3 นาที \(ล่าสุด \d\d:\d\d น\.\)$/) });
  expect(incidentValueText(active, T0 + 60000)).toMatch(/^ไม่ได้รับสัญญาณมา: 3 นาที \(ล่าสุด \d\d:\d\d น\.\)$/);
  const closed = { ...active, state: 'auto_resolved', closed_at: T0 + 240000 };
  expect(offlineFactOf(closed, T0 + 99999999)).toMatchObject({ label: 'ขาดไป', value: expect.stringMatching(/^6 นาที \(\d\d:\d\d–\d\d:\d\d น\.\)$/) }); // 120 s before opening + 240 s after
  const old = { type: 'sensor_offline', state: 'open', trigger_value: 240, opened_at: 1000, detail: {} }; // opened before t21: measured value + time open
  expect(offlineFactOf(old, 1000 + 120000)).toMatchObject({ label: 'ไม่ได้รับข้อมูลมา', value: expect.stringMatching(/^6 นาที/) });
  expect(offlineFactOf({ ...old, trigger_value: 0, state: 'auto_resolved', closed_at: 1000 + 300000 }, 1)).toMatchObject({ label: 'ขาดหายไป', value: expect.stringMatching(/^5 นาที/) });
  expect(incidentValueText({ type: 'gateway_offline', state: 'open', trigger_value: null, detail: null }, 1)).toBe('-');
  expect(incidentValueText({ type: 'temp_out_of_range', state: 'open', trigger_value: 27.44 }, 1)).toBe('27.4 °C');
  expect(offlineFactOf({ type: 'low_battery', state: 'open', trigger_value: 10 })).toBeNull();
  expect(offlineFactOf({ type: 'sensor_offline', state: 'open', trigger_value: 1200, opened_at: T0, detail: { neverReported: true, offlineSince: T0 - 1200000 } }, T0)).toMatchObject({ label: 'ยังไม่เคยส่งข้อมูลมา' });
});

test('gateway impact and "ควรตรวจ" only while the incident is not over', () => {
  const gw = { type: 'gateway_offline', state: 'open', trigger_value: 60, opened_at: 1, detail: { offlineSince: 1 }, target: { impact: { sensors: 3, rooms: ['A'] } } };
  expect(gatewayImpactFact(gw)).toEqual({ label: 'ผลกระทบ', value: 'เซนเซอร์ 3 ตัวในศูนย์ A จะไม่มีข้อมูลจนกว่า gateway กลับมา' });
  expect(checkHintOf(gw)).toBe('ปลั๊กไฟของ gateway และ Wi-Fi/hotspot ของเครื่อง server');
  const back = { ...gw, state: 'auto_resolved', closed_at: 5 };
  expect(gatewayImpactFact(back)).toBeNull();
  expect(checkHintOf(back)).toBeNull();
  // technician requested but the gateway is back (detail.onlineAt): nothing left to check
  expect(checkHintOf({ ...gw, state: 'technician_requested', detail: { offlineSince: 1, onlineAt: 4 } })).toBeNull();
  expect(checkHintOf({ type: 'temp_out_of_range', state: 'open' })).toBeNull();
});

test('flapCount and the timeline label for a re-opened incident', () => {
  expect(flapCount({ detail: { flaps: 3 } })).toBe(3);
  expect(flapCount({ detail: null })).toBe(0);
  expect(ACTION_LABEL.reopened).toBe('หลุดอีกครั้ง');
});

test('a technician_requested offline incident stops counting once the device is back (detail.onlineAt)', () => {
  const T0 = 1_000_000_000;
  const inc = { type: 'gateway_offline', state: 'technician_requested', opened_at: T0, closed_at: null, trigger_value: 120, detail: { offlineSince: T0 - 120000, onlineAt: T0 + 180000 } };
  expect(offlineFactOf(inc, T0 + 99999999)).toMatchObject({ label: 'ขาดไป', value: expect.stringMatching(/^5 นาที/) }); // 120 s before opening + 180 s after, not days
  const still = { ...inc, detail: { offlineSince: T0 - 120000 } };
  expect(offlineFactOf(still, T0 + 180000)).toMatchObject({ label: 'ไม่ได้รับสัญญาณมา', value: expect.stringMatching(/^5 นาที/) });
  // a human closes it hours after the device came back: the outage still ended at onlineAt, not at closed_at
  const closedLater = { ...inc, state: 'resolved', closed_at: T0 + 3 * 3600000 };
  expect(offlineFactOf(closedLater, T0 + 99999999)).toMatchObject({ label: 'ขาดไป', value: expect.stringMatching(/^5 นาที/) });
});
