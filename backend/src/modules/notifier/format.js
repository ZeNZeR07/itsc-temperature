import { typeTitle, formatDurationTh, offlineForText, recoveredValueText } from '../../../../shared/incidentText.js';

const ICONS = { opened: '🔴', reopened: '🔴', reminder: '🔁', recovered: '🟢', technician_requested: '🛠' };

const TARGET_LABELS = { sensor: 'เซนเซอร์', gateway: 'Gateway', ac: 'แอร์', ac_zone: 'โซนแอร์' };

const STATUS = { opened: 'เปิดอยู่', reopened: 'หลุดอีกครั้ง', reminder: 'ยังไม่แก้ไข', recovered: 'กลับสู่ปกติ', technician_requested: 'แจ้งช่างแล้ว' };

export function formatThaiDateTime(ms, timezone = 'Asia/Bangkok') {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone, year: 'numeric', month: 'numeric', day: 'numeric',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]),
  );
  return `${Number(parts.day)}/${Number(parts.month)}/${Number(parts.year) + 543} ${parts.hour}:${parts.minute}`;
}

function formatValue(incident) {
  const v = incident.trigger_value;
  if (v === null || v === undefined) return '-';
  switch (incident.type) {
    case 'low_battery': return `${Math.round(v)} %`;
    default: return `${Number(v).toFixed(1)} °C`;
  }
}

// AC units have no sensor of their own: their value is always an estimate from nearby sensors.
const isAcRule = (type) => type.startsWith('ac_');
function estimateLine(incident) {
  const v = incident.trigger_value;
  if (v === null || v === undefined) return 'ค่าประมาณ: ~ ข้อมูลไม่พอ';
  return `ค่าประมาณ: ~${Number(v).toFixed(1)} °C (จากเซนเซอร์ใกล้เคียง)`;
}

export const incidentTitle = typeTitle;

// Human Thai duration ("45 วินาที", "3 นาที", "3 ชม. 5 นาที", "6 วัน 8 ชม.") — same wording as the web UI and the PDF report.
export const formatThaiDuration = formatDurationTh;

export const isOfflineRule = (type) => type === 'gateway_offline' || type === 'sensor_offline';

// Seconds the target has been (or was) offline, for the message of `kind`.
function offlineSeconds(incident, kind, now) {
  const since = incident.detail?.offlineSince;
  if (typeof since === 'number') {
    if (kind === 'recovered') return ((incident.closed_at ?? now ?? incident.opened_at) - since) / 1000;
    if (kind === 'reminder') return ((now ?? incident.opened_at) - since) / 1000;
  }
  if (incident.trigger_value === null || incident.trigger_value === undefined) return null;
  // no recorded outage start (opened before t21): measured silence + the time the incident has been open
  const end = kind === 'recovered' ? (incident.closed_at ?? now) : kind === 'reminder' ? now : null;
  return end == null ? incident.trigger_value : incident.trigger_value + Math.max(0, (end - incident.opened_at) / 1000);
}

// A gateway has no centre: "Gateway: <name> (<topic>)", or just the name when it equals the topic.
function gatewayLine(target, incident) {
  const name = target?.name ?? incident.detail?.topic ?? '-';
  const topic = target?.topic ?? incident.detail?.topic;
  return `Gateway: ${topic && topic !== name ? `${name} (${topic})` : name}`;
}

const linkTo = (baseUrl, incident) => `ดูรายละเอียด: ${baseUrl.replace(/\/$/, '')}/incidents/${incident.id}`;

// Merged message for the Telegram rate limit: `count` drops inside `windowMin` minutes, `online` = the latest state.
export function formatFlapSummary(incident, target, { count, windowMin, online }, { baseUrl }) {
  const subject = incident.target_kind === 'gateway' ? `Gateway ${target?.name ?? incident.detail?.topic ?? '-'}` : `เซนเซอร์ ${target?.name ?? '-'}`;
  const lines = [`🔁 ${subject} หลุด/กลับมา ${count} ครั้งใน ${windowMin} นาที (ล่าสุด: ${online ? 'ออนไลน์' : 'ออฟไลน์'})`];
  if (incident.target_kind !== 'gateway' && target?.roomName) lines.push(`ศูนย์: ${target.roomName}`);
  lines.push(linkTo(baseUrl, incident));
  return lines.join('\n');
}

// incident: row from incidents service (detail already parsed); target: { name, topic, roomName }.
export function formatIncidentMessage(incident, target, kind, { baseUrl, timezone = 'Asia/Bangkok', now, note } = {}) {
  const base = incidentTitle(incident.type, incident.detail);
  // "กลับสู่ปกติ: เซนเซอร์ยังไม่เคยส่งข้อมูล" would contradict itself: the sensor has just sent data
  const neverRecovered = kind === 'recovered' && incident.type === 'sensor_offline' && incident.detail?.neverReported === true;
  const title = neverRecovered ? 'เซนเซอร์เริ่มส่งข้อมูลแล้ว' : kind === 'recovered' ? `กลับสู่ปกติ: ${base}` : kind === 'technician_requested' ? `แจ้งช่าง: ${base}` : base;
  // reopened / reminder = the moment of this message; the incident's own opened_at belongs to the first drop
  const at = kind === 'recovered' ? (incident.closed_at ?? incident.opened_at)
    : kind === 'reminder' || kind === 'reopened' || kind === 'technician_requested' ? (now ?? incident.opened_at) : incident.opened_at;
  const targetName = incident.target_kind === 'ac_zone' && incident.detail?.codes ? incident.detail.codes : (target?.name ?? '-');
  const lines = [`${ICONS[kind] ?? ICONS.opened} ${title}`];
  if (incident.target_kind === 'gateway') {
    lines.push(gatewayLine(target, incident));
  } else {
    if (target?.roomName) lines.push(`ศูนย์: ${target.roomName}`);
    lines.push(`${TARGET_LABELS[incident.target_kind] ?? 'เป้าหมาย'}: ${targetName}`);
  }
  if (isOfflineRule(incident.type)) {
    const sec = offlineSeconds(incident, kind, now);
    // nothing measurable yet (grace 0 / opened before t21): leave the line out instead of "0 วินาที"
    const line = sec != null && Math.round(sec) > 0 ? offlineForText(sec, { ended: kind === 'recovered', never: incident.detail?.neverReported === true }) : null;
    if (line) lines.push(line);
  } else if (kind === 'recovered' && (incident.type === 'temp_out_of_range' || incident.type === 'low_battery')) {
    // the value at opening is not what the target is now: say what it came back to
    const line = recoveredValueText(incident.type, { triggerValue: incident.trigger_value, clearValue: incident.detail?.clearValue });
    lines.push(line ?? 'ค่า: -');
  } else {
    lines.push(isAcRule(incident.type) ? estimateLine(incident) : `ค่า: ${formatValue(incident)}`);
  }
  if (kind === 'technician_requested' && note) lines.push(`หมายเหตุ: ${note}`);
  lines.push(`สถานะ: ${STATUS[kind] ?? STATUS.opened}`, `เวลา: ${formatThaiDateTime(at, timezone)}`, linkTo(baseUrl, incident));
  return lines.join('\n');
}
