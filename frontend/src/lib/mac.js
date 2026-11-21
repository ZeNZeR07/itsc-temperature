import { isSimulatedMac } from '../../../shared/simMac.js';
// MAC address helpers for the sensor page. The backend stores 12 lower-case hex digits.
export function normalizeMac(input) {
  const m = String(input ?? '').trim().replace(/[\s:.-]/g, '').toLowerCase();
  return /^[0-9a-f]{12}$/.test(m) ? m : null;
}

export function formatMac(mac) {
  if (!mac) return '-';
  return mac.match(/.{2}/g).join(':');
}

export function macError(input) {
  if (!String(input ?? '').trim()) return 'กรุณากรอก MAC';
  return normalizeMac(input) ? null : 'MAC ต้องเป็นเลขฐานสิบหก 12 หลัก เช่น A4:C1:38:XX:XX:XX';
}

// A sensor a gateway merely heard is named after the gateway's own label ("MI_A4C1384167E1", "MI_C"), not by a person.
export function hasAutoName(s) {
  return !s.name || /^mi_/i.test(s.name) || s.name.toLowerCase() === String(s.mac ?? '').toLowerCase();
}

// What to call a sensor in titles, toasts and aria-labels: its MAC while it is in no centre and only has the gateway's label.
export function sensorTitle(s) {
  return s.room_id == null && hasAutoName(s) ? formatMac(s.mac) : s.name;
}

// The gateway's label shown in grey next to a MAC title; null when it adds nothing (it is just the MAC again).
export function gatewayLabel(s) {
  if (sensorTitle(s) === s.name) return null;
  return s.name && s.name.toLowerCase() !== `mi_${s.mac}` ? s.name : null;
}

// A simulated sensor (the dev simulator) has a MAC in the locally administered range 02:51:4d that real hardware can never have.
// One helper for every page (the rule itself lives in shared/simMac.js, which the backend also uses).
export { isSimulatedMac } from '../../../shared/simMac.js';

// Lists for viewers do not carry the MAC: the server sends `simulated` there; admin lists have the MAC.
export function isSimulated(sensor) {
  return sensor?.simulated === true || isSimulatedMac(sensor?.mac);
}
