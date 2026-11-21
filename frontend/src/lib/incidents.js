import { formatEstimate, formatTemp } from './format.js';
import { ACTION_LABEL, OVER_LABEL, checkHintText, impactFact, offlineFact, offlineForText, overRangeText } from '../../../shared/incidentText.js';

// Type / state / action wording lives in shared/incidentText.js (also used by Telegram and the PDF report).
export { TYPE_TITLE, STATE_LABEL, ACTION_LABEL, typeTitle, stateLabel, actionLabel } from '../../../shared/incidentText.js';

const STATE_TONE = { open: 'danger', technician_requested: 'warning', auto_resolved: 'ok', resolved: 'ok' };
export const stateTone = (s) => STATE_TONE[s] ?? 'neutral';

export const isAcIncident = (type) => typeof type === 'string' && type.startsWith('ac_');

// Same units as the Telegram message (backend notifier/format.js).
export function formatTriggerValue(type, v) {
  if (v === null || v === undefined || Number.isNaN(v)) return '-';
  switch (type) {
    case 'sensor_offline':
    case 'gateway_offline':
      return offlineForText(v) ?? '-';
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

// What the page says about a temperature / battery incident that came back, in the words of the Telegram recovery message
// (shared/incidentText.js): the value when it came back, and for temperature how long it was out of range and how high / low it went.
// null for every other incident and for ones closed before the value was recorded (detail.clearValue).
export function recoveredValue(incident) {
  const v = incident.detail?.clearValue;
  if (typeof v !== 'number') return null;
  if (incident.type === 'temp_out_of_range') return { label: 'อุณหภูมิตอนกลับเข้าเกณฑ์', value: formatTemp(v) };
  if (incident.type === 'low_battery') return { label: 'แบตเตอรี่ตอนกลับเป็นปกติ', value: `${Math.round(v)}%` };
  return null;
}

// '23 นาที (12:33–12:56 น.) · สูงสุด 26.4 °C' under "เกินเกณฑ์นาน" — only an incident the system closed itself (a human close time says nothing).
export function overRangeLine(incident) {
  if (incident.type !== 'temp_out_of_range' || incident.state !== 'auto_resolved' || incident.closed_at == null) return null;
  const direction = incident.detail?.direction;
  const text = overRangeText({ direction, openedAt: incident.opened_at, closedAt: incident.closed_at, peak: incident.peak ?? null });
  return text === null ? null : { label: OVER_LABEL[direction] ?? 'อยู่นอกเกณฑ์นาน', value: text };
}

export const isOfflineIncident = (type) => type === 'sensor_offline' || type === 'gateway_offline';

// The outage is over: the incident is closed, or the device is back (detail.onlineAt) while a technician was requested.
export const isOfflineEnded = (incident) =>
  incident.state === 'auto_resolved' || incident.state === 'resolved' || typeof incident.detail?.onlineAt === 'number';

// The outage facts of an offline incident in the words of the Telegram message (shared/incidentText.js): { label, value } or null.
// Still offline -> "ไม่ได้รับข้อมูลมา: 17 นาที (ค่าล่าสุด 08:40 น.)"; ended -> "ขาดหายไป: 5 นาที (08:40–08:45 น.)".
// A technician_requested incident is never auto-closed, but the device may be back: detail.onlineAt ends the outage (also after a human closes it later).
export function offlineFactOf(incident, now = Date.now()) {
  if (!isOfflineIncident(incident.type)) return null;
  const ended = isOfflineEnded(incident);
  const onlineAt = incident.detail?.onlineAt;
  const endAt = ended ? (typeof onlineAt === 'number' ? onlineAt : incident.closed_at ?? now) : now;
  return offlineFact(incident, { ended, endAt });
}

// "ผลกระทบ: …" of a gateway that is still offline, and "ควรตรวจ: …" of an incident that is not over — null when they do not apply.
export const gatewayImpactFact = (incident) => (incident.type === 'gateway_offline' && !isOfflineEnded(incident) && isActiveState(incident.state) ? impactFact(incident.target) : null);
// (the Telegram message of a technician_requested incident leaves it out: somebody is already on it)
export const checkHintOf = (incident) => (incident.state === 'open' && !isOfflineEnded(incident) ? checkHintText(incident) : null);
const isActiveState = (s) => s === 'open' || s === 'technician_requested';

// What the "ค่า" cell / box shows for an incident: offline incidents say how long the target is (was) offline.
export function incidentValueText(incident, now = Date.now()) {
  if (!isOfflineIncident(incident.type)) return formatTriggerValue(incident.type, incident.trigger_value);
  const f = offlineFactOf(incident, now);
  return f ? `${f.label}: ${f.value}` : '-';
}

// How many times the target dropped again after its incident had auto-resolved (the incident was re-opened, not duplicated).
export const flapCount = (incident) => Number(incident.detail?.flaps) || 0;

// When the latest re-open happened (= when the outage now being counted began); null when the incident never re-opened.
export function lastReopenedAt(incident) {
  const at = incident.detail?.lastReopenedAt;
  if (typeof at === 'number') return at;
  const times = (incident.events ?? []).filter((e) => e.action === 'reopened').map((e) => e.at);
  return times.length ? Math.max(...times) : null;
}

export function targetName(incident) {
  return incident.target?.name ?? incident.detail?.codes ?? '-';
}

// The question asked before "ซ่อมแล้ว" when the target is STILL abnormal (incident.stillAbnormal from the server): closing it now
// would only make the system open the same incident again in the next check.
const STILL_ABNORMAL = {
  sensor_offline: 'เซนเซอร์ยังออฟไลน์',
  gateway_offline: 'Gateway ยังออฟไลน์',
  temp_out_of_range: 'อุณหภูมิยังอยู่นอกเกณฑ์',
  low_battery: 'แบตเตอรี่ยังต่ำอยู่',
};
export function stillAbnormalMessage(incident) {
  const what = STILL_ABNORMAL[incident.type] ?? (isAcIncident(incident.type) ? 'แอร์ยังผิดปกติอยู่' : 'ยังผิดปกติอยู่');
  const then = isOfflineIncident(incident.type) ? 'ระบบจะเปิดใหม่ถ้ายังไม่ส่งข้อมูล' : 'ระบบจะเปิดเหตุการณ์ใหม่ถ้ายังผิดปกติในรอบตรวจถัดไป';
  return `${what} ปิดเหตุการณ์ไว้ก่อนไหม? ${then}`;
}

// How the technician was told, kept on the "แจ้งช่าง" timeline event by the server (channel 'telegram' | 'none') so it survives a
// reload and every viewer sees it. null = unknown (a request made before the channel was recorded, or not requested at all).
export const TELEGRAM_SENT = 'แจ้งทาง Telegram แล้ว';
export const TELEGRAM_NOT_SENT = 'ยังไม่ได้ส่ง Telegram (ยังไม่ตั้งค่า) — โทรแจ้งช่างเอง';
export function technicianChannel(incident) {
  const e = [...(incident?.events ?? [])].reverse().find((x) => x.action === 'technician_requested');
  return e?.channel === 'telegram' || e?.channel === 'none' ? e.channel : null;
}
// Timeline wording of one event: "แจ้งช่าง (ไม่ได้ส่ง Telegram)" says at a glance whether somebody still has to phone.
export function eventLabel(e) {
  const base = ACTION_LABEL[e.action] ?? e.action;
  if (e.action !== 'technician_requested') return base;
  if (e.channel === 'telegram') return `${base} (ส่ง Telegram แล้ว)`;
  if (e.channel === 'none') return `${base} (ไม่ได้ส่ง Telegram)`;
  return base;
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
