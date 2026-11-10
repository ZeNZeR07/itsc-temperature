// One Thai vocabulary for incidents + one duration wording, used by the browser (incidents pages, dashboard), the Telegram texts
// and the PDF/CSV reports — so the same incident type / state / duration never reads two ways.

export const TYPE_TITLE = {
  temp_out_of_range: 'อุณหภูมินอกเกณฑ์',
  sensor_offline: 'เซนเซอร์หยุดส่งข้อมูล',
  gateway_offline: 'Gateway ออฟไลน์',
  low_battery: 'แบตเตอรี่เซนเซอร์ต่ำ',
  ac_zone_hotter: 'โซนแอร์ร้อนกว่าโซนอื่น',
  ac_baseline_dev: 'โซนแอร์ผิดจากค่าปกติ',
  ac_slow_cooldown: 'ห้องเย็นช้าหลังเปิดแอร์',
};

export const STATE_LABEL = {
  open: 'เปิดอยู่',
  technician_requested: 'แจ้งช่างแล้ว',
  auto_resolved: 'กลับปกติเอง',
  resolved: 'ซ่อมแล้ว',
};

export const ACTION_LABEL = {
  opened: 'เปิดเหตุการณ์',
  reopened: 'หลุดอีกครั้ง',
  reminder: 'แจ้งเตือนซ้ำ',
  auto_resolved: 'กลับสู่ปกติ (ระบบปิดอัตโนมัติ)',
  technician_requested: 'แจ้งช่าง',
  resolved: 'ซ่อมแล้ว',
  note: 'หมายเหตุ',
};

export const typeTitle = (t) => TYPE_TITLE[t] ?? t;
export const stateLabel = (s) => STATE_LABEL[s] ?? s;
export const actionLabel = (a) => ACTION_LABEL[a] ?? a;

// Seconds → '45 วินาที' / '4 นาที' / '3 ชม. 5 นาที' / '6 วัน 8 ชม.' (units drop when zero; days show no minutes).
// Returns null when there is nothing to format (callers choose their own placeholder).
export function formatDurationTh(sec) {
  if (sec === null || sec === undefined || Number.isNaN(sec)) return null;
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} วินาที`;
  const totalMin = Math.round(s / 60);
  if (totalMin < 60) return `${totalMin} นาที`;
  const totalH = Math.floor(totalMin / 60);
  const min = totalMin % 60;
  if (totalH < 24) return min ? `${totalH} ชม. ${min} นาที` : `${totalH} ชม.`;
  const days = Math.floor(totalH / 24);
  const h = totalH % 24;
  return h ? `${days} วัน ${h} ชม.` : `${days} วัน`;
}

// 'ออฟไลน์มาแล้ว 6 วัน 8 ชม.' — the only wording for "how long has / had the target been offline", on every surface.
export const offlineForText = (sec) => {
  const d = formatDurationTh(sec);
  return d === null ? null : `ออฟไลน์มาแล้ว ${d}`;
};
