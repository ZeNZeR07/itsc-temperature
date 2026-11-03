import { test, expect } from 'vitest';
import { formatTriggerValue, stateTone, targetName, nextStep } from './incidents.js';

test('formatTriggerValue uses the unit of the rule, not always °C', () => {
  expect(formatTriggerValue('temp_out_of_range', 27.44)).toBe('27.4 °C');
  expect(formatTriggerValue('low_battery', 15)).toBe('15%');
  expect(formatTriggerValue('sensor_offline', 240)).toBe('ไม่มีข้อมูลมา 4 นาที');
  expect(formatTriggerValue('gateway_offline', 45)).toBe('ไม่มีข้อมูลมา 45 วินาที');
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
