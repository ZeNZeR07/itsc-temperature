import { test, expect } from 'vitest';
import { parseSensorMessage } from '../../backend/src/modules/ingest/parseTasmota.js';
import { buildSensorPayload } from '../src/payload.js';
import { SCENARIOS, DEFAULT_SENSORS } from '../src/scenarios.js';

const states = [
  { mac: '02514d000001', label: 'MI_02514D000001', temp: 24.7, humidity: 55.1, battery: 88, rssi: -71 },
  { mac: '02514d000002', label: 'MI_02514D000002', temp: 25.3, humidity: 50.2, battery: 76, rssi: -64 },
  { mac: '02514d000003', label: 'MI_02514D000003', temp: 22.1, humidity: 60, battery: 90, rssi: -80 },
];

test('payload parses back into all 3 readings with the same values', () => {
  const text = buildSensorPayload(states, new Date(2026, 6, 30, 10, 0, 0));
  const parsed = parseSensorMessage('tele/sim_gw/SENSOR', text, 5);
  expect(parsed.rejected).toEqual([]);
  expect(parsed.readings).toHaveLength(3);
  states.forEach((s, i) => {
    expect(parsed.readings[i]).toEqual({ mac: s.mac, gateway: 'sim_gw', ts: 5, temp_raw: s.temp,
      humidity: s.humidity, battery: s.battery, rssi: s.rssi, label: s.label });
  });
});

test('Time is local ISO without Z; value keys match Tasmota format', () => {
  const obj = JSON.parse(buildSensorPayload(states, new Date(2026, 6, 30, 10, 5, 9)));
  expect(obj.Time).toBe('2026-07-30T10:05:09');
  expect(obj.MI_02514D000001).toEqual({ mac: '02514d000001', Temperature: 24.7, Humidity: 55.1, Battery: 88, RSSI: -71 });
});

test('default sensors are the three from the plan', () => {
  expect(DEFAULT_SENSORS.map((s) => [s.mac, s.label])).toEqual([
    ['02514d000001', 'MI_02514D000001'], ['02514d000002', 'MI_02514D000002'], ['02514d000003', 'MI_02514D000003']]);
});

test('normal stays within 23–25 °C', () => {
  for (let t = 0; t <= 120; t += 1) {
    for (const s of SCENARIOS.normal(t, DEFAULT_SENSORS)) {
      expect(s.temp).toBeGreaterThanOrEqual(23);
      expect(s.temp).toBeLessThanOrEqual(25);
    }
  }
});

test('ac_fault: sensor index 2 starts at 24 and caps at 29', () => {
  expect(SCENARIOS.ac_fault(0, DEFAULT_SENSORS)[2].temp).toBe(24);
  expect(SCENARIOS.ac_fault(30, DEFAULT_SENSORS)[2].temp).toBe(27);
  expect(SCENARIOS.ac_fault(60, DEFAULT_SENSORS)[2].temp).toBe(29);
  expect(SCENARIOS.ac_fault(500, DEFAULT_SENSORS)[2].temp).toBe(29);
});

test('sensor_offline drops index 1 after minute 2', () => {
  expect(SCENARIOS.sensor_offline(2, DEFAULT_SENSORS)).toHaveLength(3);
  const after = SCENARIOS.sensor_offline(3, DEFAULT_SENSORS);
  expect(after).toHaveLength(2);
  expect(after.map((s) => s.mac)).not.toContain('02514d000002');
});

test('low_battery sets battery of index 0 to 15', () => {
  const s = SCENARIOS.low_battery(0, DEFAULT_SENSORS);
  expect(s[0].battery).toBe(15);
  expect(s[1].battery).toBeGreaterThan(15);
});
