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
  return normalizeMac(input) ? null : 'MAC ต้องเป็นเลขฐานสิบหก 12 หลัก เช่น a4:c1:38:41:67:e1';
}
