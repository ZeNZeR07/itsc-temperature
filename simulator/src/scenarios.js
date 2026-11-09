// Fake MACs (a4:c1:38 + 00:..): the 2nd was a4c138ea7953 until 9 Nov, which turned out to be a REAL sensor's MAC at ITSC.
export const DEFAULT_SENSORS = [
  { mac: 'a4c1384167e1', label: 'MI_A4C1384167E1' },
  { mac: 'a4c138000202', label: 'MI_A4C138000202' },
  { mac: 'a4c138000003', label: 'MI_A4C138000003' },
];

const round1 = (x) => Math.round(x * 10) / 10;

// Healthy baseline: 23–25 °C sine wave (30 min period), phase-shifted per sensor.
function normalState(tMin, base) {
  return base.map((s, i) => ({
    mac: s.mac,
    label: s.label,
    temp: round1(24 + Math.sin((2 * Math.PI * tMin) / 30 + i * 2)),
    humidity: round1(55 + 5 * Math.sin((2 * Math.PI * tMin) / 45 + i)),
    battery: 88 - i * 6,
    rssi: -65 - i * 7,
  }));
}

export const SCENARIOS = {
  normal: (tMin, base) => normalState(tMin, base),

  // Sensor index 2 drifts from 24 °C upward by 0.1 °C per minute, capped at 29 °C.
  ac_fault(tMin, base) {
    const out = normalState(tMin, base);
    if (out[2]) out[2].temp = round1(Math.min(24 + 0.1 * tMin, 29));
    return out;
  },

  // Sensor index 1 stops reporting after minute 2.
  sensor_offline(tMin, base) {
    const out = normalState(tMin, base);
    return tMin > 2 ? out.filter((_, i) => i !== 1) : out;
  },

  low_battery(tMin, base) {
    const out = normalState(tMin, base);
    if (out[0]) out[0].battery = 15;
    return out;
  },
};
