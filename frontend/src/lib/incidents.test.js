import { test, expect } from 'vitest';
import { ACTION_LABEL, flapCount, lastReopenedAt, formatTriggerValue, incidentValueText, offlineSeconds, stateTone, targetName, nextStep } from './incidents.js';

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
test('offline incidents say how long the target is / was offline (from detail.offlineSince), not "ค่า: 0 วินาที"', () => {
  const T0 = 1_000_000_000;
  const active = { type: 'gateway_offline', state: 'open', opened_at: T0, closed_at: null, trigger_value: 120, detail: { offlineSince: T0 - 120000 } };
  expect(offlineSeconds(active, T0 + 60000)).toBe(180);
  expect(incidentValueText(active, T0 + 60000)).toBe('ออฟไลน์มาแล้ว 3 นาที');
  const closed = { ...active, state: 'auto_resolved', closed_at: T0 + 240000 };
  expect(incidentValueText(closed, T0 + 99999999)).toBe('ออฟไลน์นาน 6 นาที'); // 120 s before opening + 240 s after
  const old = { type: 'sensor_offline', state: 'open', trigger_value: 240, opened_at: 1000, detail: {} }; // opened before t21: measured value + time open
  expect(incidentValueText(old, 1000 + 120000)).toBe('ออฟไลน์มาแล้ว 6 นาที');
  expect(incidentValueText({ ...old, trigger_value: 0, state: 'auto_resolved', closed_at: 1000 + 300000 }, 1)).toBe('ออฟไลน์นาน 5 นาที'); // ended: never "มาแล้ว" (reads as still offline)
  expect(incidentValueText({ type: 'gateway_offline', state: 'open', trigger_value: null, detail: null }, 1)).toBe('-');
  expect(incidentValueText({ type: 'temp_out_of_range', state: 'open', trigger_value: 27.44 }, 1)).toBe('27.4 °C');
});

test('flapCount and the timeline label for a re-opened incident', () => {
  expect(flapCount({ detail: { flaps: 3 } })).toBe(3);
  expect(flapCount({ detail: null })).toBe(0);
  expect(ACTION_LABEL.reopened).toBe('หลุดอีกครั้ง');
});

test('a technician_requested offline incident stops counting once the device is back (detail.onlineAt)', () => {
  const T0 = 1_000_000_000;
  const inc = { type: 'gateway_offline', state: 'technician_requested', opened_at: T0, closed_at: null, trigger_value: 120, detail: { offlineSince: T0 - 120000, onlineAt: T0 + 180000 } };
  expect(offlineSeconds(inc, T0 + 99999999)).toBe(300); // 120 s before opening + 180 s after, not days
  expect(incidentValueText(inc, T0 + 99999999)).toBe('ออฟไลน์นาน 5 นาที');
  const still = { ...inc, detail: { offlineSince: T0 - 120000 } };
  expect(incidentValueText(still, T0 + 180000)).toBe('ออฟไลน์มาแล้ว 5 นาที');
  // a human closes it hours after the device came back: the outage still ended at onlineAt, not at closed_at
  const closedLater = { ...inc, state: 'resolved', closed_at: T0 + 3 * 3600000 };
  expect(offlineSeconds(closedLater, T0 + 99999999)).toBe(300);
  expect(incidentValueText(closedLater, T0 + 99999999)).toBe('ออฟไลน์นาน 5 นาที');
});

test('lastReopenedAt: detail.lastReopenedAt, else the newest "reopened" event, else null', () => {
  expect(lastReopenedAt({ detail: { flaps: 1, lastReopenedAt: 5000 } })).toBe(5000);
  expect(lastReopenedAt({ detail: { flaps: 1 }, events: [{ action: 'reopened', at: 10 }, { action: 'reopened', at: 30 }, { action: 'note', at: 40 }] })).toBe(30);
  expect(lastReopenedAt({ detail: null })).toBeNull();
  expect(lastReopenedAt({ detail: { flaps: 1 } })).toBeNull();
});

test('g7: recoveredValue = the value it came back with, only for temperature / battery', async () => {
  const { recoveredValue } = await import('./incidents.js');
  expect(recoveredValue({ type: 'temp_out_of_range', trigger_value: 26.14, detail: { clearValue: 25.83 } })).toEqual({ label: 'อุณหภูมิตอนกลับเข้าเกณฑ์', value: '25.8 °C' });
  expect(recoveredValue({ type: 'low_battery', trigger_value: 15, detail: { clearValue: 96 } })).toEqual({ label: 'แบตเตอรี่ตอนกลับเป็นปกติ', value: '96%' });
  expect(recoveredValue({ type: 'temp_out_of_range', trigger_value: 26.1, detail: {} })).toBeNull();
  expect(recoveredValue({ type: 'sensor_offline', trigger_value: 300, detail: { clearValue: 300 } })).toBeNull();
});
