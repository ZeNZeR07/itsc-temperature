import { formatDurationTh } from '../../../shared/incidentText.js';
import { THAI_MONTHS_SHORT } from './thaiDate.js';

const TZ = 'Asia/Bangkok';
export const NO_DATA = 'ไม่มีข้อมูล';

const missing = (v) => v === null || v === undefined || Number.isNaN(v);

export function formatTemp(v) {
  if (missing(v)) return NO_DATA;
  return `${Number(v).toFixed(1)} °C`;
}

// AC units have no sensor of their own: their temperature is always an IDW estimate from nearby sensors.
export const ESTIMATE_NOTE = '~ = ค่าประมาณจากเซนเซอร์ใกล้เคียง (แอร์ไม่มีเซนเซอร์ของตัวเอง)';
export const ESTIMATE_NOT_ENOUGH = '~ ข้อมูลไม่พอ';

// '~24.2 °C'; '~ ข้อมูลไม่พอ' when the AC is too far from every sensor (enough === false); 'ไม่มีข้อมูล' when no estimate.
export function formatEstimate(v, enough = true) {
  if (missing(v)) return NO_DATA;
  if (enough === false) return ESTIMATE_NOT_ENOUGH;
  return `~${Number(v).toFixed(1)} °C`;
}

// '18.0–26.0 °C' — the in-range band shown next to dashboards and rules.
export function formatRange(min, max) {
  if (missing(min) || missing(max)) return NO_DATA;
  return `${Number(min).toFixed(1)}–${Number(max).toFixed(1)} °C`;
}

export function formatPercent(v, digits = 0) {
  if (missing(v)) return NO_DATA;
  return `${Number(v).toFixed(digits)}%`;
}

function bkkParts(ms, opts) {
  const parts = new Intl.DateTimeFormat('en-GB-u-ca-buddhist', { timeZone: TZ, hourCycle: 'h23', ...opts }).formatToParts(
    new Date(ms),
  );
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return get;
}

// Thai short date used everywhere (tables, cards, pickers): '3 พ.ย. 2569' — Buddhist year, Asia/Bangkok.
const thaiDay = (get, withYear) => `${Number(get('day'))} ${THAI_MONTHS_SHORT[Number(get('month')) - 1]}${withYear ? ` ${get('year')}` : ''}`;

// '3 พ.ย. 2569 14:05'
export function formatDateTime(ms) {
  if (missing(ms)) return NO_DATA;
  const get = bkkParts(ms, { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `${thaiDay(get, true)} ${get('hour')}:${get('minute')}`;
}

// '14:05' — chart ticks and "read at" labels.
export function formatTime(ms) {
  if (missing(ms)) return NO_DATA;
  const get = bkkParts(ms, { hour: '2-digit', minute: '2-digit' });
  return `${get('hour')}:${get('minute')}`;
}

// '3 พ.ย. 14:05' — chart ticks and rows spanning several days (no year).
export function formatDayTime(ms) {
  if (missing(ms)) return NO_DATA;
  const get = bkkParts(ms, { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `${thaiDay(get, false)} ${get('hour')}:${get('minute')}`;
}

// '3 พ.ย. 2569'. Accepts epoch ms or a 'YYYY-MM-DD' calendar date (as produced by <input type="date">).
export function formatDate(v) {
  if (missing(v) || v === '') return NO_DATA;
  const ms = typeof v === 'string' ? Date.parse(`${v}T12:00:00+07:00`) : v;
  if (Number.isNaN(ms)) return NO_DATA;
  return thaiDay(bkkParts(ms, { day: 'numeric', month: 'numeric', year: 'numeric' }), true);
}

// '5 นาทีที่แล้ว'
export function formatAgo(ms, now = Date.now()) {
  if (missing(ms)) return NO_DATA;
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'เมื่อสักครู่';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} นาทีที่แล้ว`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} ชั่วโมงที่แล้ว`;
  return `${Math.floor(h / 24)} วันที่แล้ว`;
}

// Seconds → '4 นาที' / '3 ชม. 5 นาที' / '6 วัน 8 ชม.' (shared wording: shared/incidentText.js, also used by Telegram + PDF).
export function formatDuration(sec) {
  return formatDurationTh(sec) ?? NO_DATA;
}

// Like formatDuration but never rounds: '2 นาที 30 วินาที', '1 ชั่วโมง 30 นาที 30 วินาที'. For rule thresholds the admin typed.
export function formatDurationExact(sec) {
  if (missing(sec)) return NO_DATA;
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const parts = [];
  if (h) parts.push(`${h} ชั่วโมง`);
  if (m) parts.push(`${m} นาที`);
  if (r || parts.length === 0) parts.push(`${r} วินาที`);
  return parts.join(' ');
}

// "พี่นุ่น (เจ้าหน้าที่)" → "พี่นุ่น": the role has its own badge, so a bracketed role already in the name is not repeated.
export function plainName(name) {
  return String(name ?? '').replace(/\s*\((ผู้ดูแลระบบ|เจ้าหน้าที่|ผู้เข้าชม)\)\s*$/, '') || String(name ?? '');
}

const ROLE_LABEL = { admin: 'ผู้ดูแลระบบ', staff: 'เจ้าหน้าที่', viewer: 'ผู้เข้าชม' };
export function roleLabel(role) {
  return ROLE_LABEL[role] ?? role;
}
