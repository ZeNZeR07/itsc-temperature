// How a sensor's radio signal (RSSI, dBm) and battery are described on every page that shows them.
// Thresholds are kept here only, so the list, the centre page, the detail page and the plan cards agree.
export const RSSI_GOOD = -70; // >= -70 dBm: good
export const RSSI_FAIR = -80; // -70 .. -80 dBm: fair; below: weak
export const LOW_BATTERY_PCT = 20; // < 20 % is shown as "แบตต่ำ"

const missing = (v) => v === null || v === undefined || Number.isNaN(Number(v));

// { level, label, text, tone } or null when there is no reading. tone matches StatusBadge / Tailwind colour choices.
export function signalInfo(rssi) {
  if (missing(rssi)) return null;
  const v = Number(rssi);
  const [level, label, tone] = v >= RSSI_GOOD ? ['good', 'ดี', 'ok'] : v >= RSSI_FAIR ? ['fair', 'พอใช้', 'warning'] : ['weak', 'อ่อน', 'danger'];
  return { level, label, tone, value: v, text: `${label} (${v} dBm)` };
}

// { low, text, warning } or null when there is no reading. warning is the short label shown beside a low battery.
export function batteryInfo(pct) {
  if (missing(pct)) return null;
  const v = Number(pct);
  const low = v < LOW_BATTERY_PCT;
  return { low, value: v, text: `${v}%`, warning: low ? 'แบตต่ำ' : null };
}
