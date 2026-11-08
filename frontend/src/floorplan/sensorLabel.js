import { formatTemp } from '../lib/format.js';

export const SENSOR_OFF_LABEL = 'ปิดใช้';
export const SENSOR_GREY = '#94a3b8';

// Value text of a sensor pin on the plans: switched off by an admin ("ปิดใช้", grey, no value), offline, or the temperature.
export function sensorValueText(s) {
  if (s.state === 'disabled') return SENSOR_OFF_LABEL;
  return s.online ? formatTemp(s.temp ?? null) : 'ออฟไลน์';
}

// Grey for offline and switched-off sensors, red when out of range, green otherwise.
export function sensorFill(s) {
  if (s.state === 'disabled' || !s.online) return SENSOR_GREY;
  return s.inRange === false ? '#dc2626' : '#16a34a';
}
