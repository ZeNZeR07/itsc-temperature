import { formatDuration, formatEstimate, formatTemp } from './format.js';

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
  reminder: 'แจ้งเตือนซ้ำ',
  auto_resolved: 'กลับสู่ปกติ (ระบบปิดอัตโนมัติ)',
  technician_requested: 'แจ้งช่าง',
  resolved: 'ซ่อมแล้ว',
  note: 'หมายเหตุ',
};

export const typeTitle = (t) => TYPE_TITLE[t] ?? t;
export const stateLabel = (s) => STATE_LABEL[s] ?? s;

const STATE_TONE = { open: 'danger', technician_requested: 'warning', auto_resolved: 'ok', resolved: 'ok' };
export const stateTone = (s) => STATE_TONE[s] ?? 'neutral';

export const isAcIncident = (type) => typeof type === 'string' && type.startsWith('ac_');

// Same units as the Telegram message (backend notifier/format.js).
export function formatTriggerValue(type, v) {
  if (v === null || v === undefined || Number.isNaN(v)) return '-';
  switch (type) {
    case 'sensor_offline':
    case 'gateway_offline':
      return `ไม่มีข้อมูลมา ${formatDuration(v)}`;
    case 'low_battery':
      return `${Math.round(v)}%`;
    case 'ac_zone_hotter':
    case 'ac_baseline_dev':
    case 'ac_slow_cooldown':
      return formatEstimate(v);
    default:
      return formatTemp(v);
  }
}

export function targetName(incident) {
  return incident.target?.name ?? incident.detail?.codes ?? '-';
}

// Plain-Thai guidance per state, following the state machine in spec §5.4.
const NEXT_STEP = {
  open:
    'ตรวจสอบหน้างาน ถ้าต้องให้ช่างมาแก้ กด “แจ้งช่าง” (ระบบจะหยุดแจ้งเตือนซ้ำ และจะไม่ปิดเหตุการณ์เองจนกว่าจะกด “ซ่อมแล้ว”) ถ้าแก้เองเสร็จแล้วกด “ซ่อมแล้ว” ได้เลย ถ้าค่ากลับปกติเอง ระบบจะปิดให้อัตโนมัติ',
  technician_requested:
    'แจ้งช่างแล้ว รอช่างดำเนินการ เมื่อซ่อมเสร็จให้กด “ซ่อมแล้ว” — ระบบจะไม่ปิดเหตุการณ์นี้เองแม้ค่ากลับปกติ',
  auto_resolved: 'ค่ากลับสู่ปกติแล้ว ระบบปิดเหตุการณ์ให้อัตโนมัติ ไม่ต้องดำเนินการเพิ่ม',
  resolved: 'ปิดเหตุการณ์แล้ว ถ้ายังผิดปกติอยู่ ระบบจะเปิดเหตุการณ์ใหม่ในรอบตรวจถัดไป',
};
// Viewers have no action buttons, so tell them who acts instead of which button to press.
const VIEWER_NEXT_STEP = {
  open: 'เจ้าหน้าที่จะตรวจสอบหน้างานและแจ้งช่างถ้าจำเป็น ถ้าค่ากลับปกติเอง ระบบจะปิดให้อัตโนมัติ',
  technician_requested: 'แจ้งช่างแล้ว รอช่างดำเนินการ เจ้าหน้าที่จะปิดเหตุการณ์เมื่อซ่อมเสร็จ',
};
export const nextStep = (s, role) => (role === 'viewer' && VIEWER_NEXT_STEP[s]) || NEXT_STEP[s] || '';
