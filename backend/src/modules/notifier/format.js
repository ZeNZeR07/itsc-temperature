import {
  typeTitle, recoveredTitle, technicianTitle, FLAP_TITLE, formatDurationTh, tempDirection, tempWithRange, overRangeText, OVER_LABEL,
  formatThaiDateTimeTh, timeSpanText, offlineFact, impactFact, checkHintText,
} from '../../../../shared/incidentText.js';

// Every Telegram text comes from here, built on the same shared helpers as the incident pages (shared/incidentText.js).
// One fact per line, "หัวข้อ: ค่า", no "สถานะ:" line (the heading already says what happened).

const ICONS = { opened: '🔴', reopened: '🔴', reminder: '🔁', recovered: '🟢', technician_requested: '🛠' };
// the heading's own icon: a low temperature is blue, a battery is a battery
const typeIcon = (incident, kind, direction) => {
  if (kind !== 'opened' && kind !== 'reopened') return ICONS[kind] ?? ICONS.opened;
  if (incident.type === 'low_battery') return '🔋';
  if (incident.type === 'temp_out_of_range' && direction === 'low') return '🔵';
  return ICONS.opened;
};

const TARGET_LABELS = { sensor: 'เซนเซอร์', gateway: 'Gateway', ac: 'แอร์', ac_zone: 'โซนแอร์' };

export const incidentTitle = typeTitle;

// Human Thai duration ("45 วินาที", "3 นาที", "3 ชม. 5 นาที", "6 วัน 8 ชม.") — same wording as the web UI and the PDF report.
export const formatThaiDuration = formatDurationTh;

export const isOfflineRule = (type) => type === 'gateway_offline' || type === 'sensor_offline';
const isAcRule = (type) => type.startsWith('ac_');

// A gateway has no centre: "Gateway: <name> (<topic>)", or just the name when it equals the topic.
function gatewayLine(target, incident) {
  const name = target?.name ?? incident.detail?.topic ?? '-';
  const topic = target?.topic ?? incident.detail?.topic;
  return `Gateway: ${topic && topic !== name ? `${name} (${topic})` : name}`;
}

const linkTo = (baseUrl, incident) => `ดูรายละเอียด: ${String(baseUrl).replace(/\/$/, '')}/incidents/${incident.id}`;

// Where the message says the target is: "ศูนย์: …" + "เซนเซอร์: <full name as stored>" (a gateway: its own line).
function whereLines(incident, target) {
  if (incident.target_kind === 'gateway') return [gatewayLine(target, incident)];
  const name = incident.target_kind === 'ac_zone' && incident.detail?.codes ? incident.detail.codes : (target?.name ?? '-');
  return [...(target?.roomName ? [`ศูนย์: ${target.roomName}`] : []), `${TARGET_LABELS[incident.target_kind] ?? 'เป้าหมาย'}: ${name}`];
}

// Merged message for the Telegram rate limit: `count` drops inside `windowMin` minutes, `online` = the latest state.
export function formatFlapSummary(incident, target, { count, windowMin, online }, { baseUrl }) {
  return [
    `⚠️ ${FLAP_TITLE}`,
    ...whereLines(incident, target),
    `หลุดแล้วกลับมา: ${count} ครั้งใน ${windowMin} นาที`,
    `ตอนนี้: ${online ? 'เชื่อมต่อได้แล้ว' : 'ยังหลุดอยู่'}`,
    linkTo(baseUrl, incident),
  ].join('\n');
}

// incident: row from incidents service (detail already parsed, `peak` for temperature); target: { name, topic, roomName, impact }.
// opts.bounds = { min, max } temperature limits from the settings; opts.by = who pressed แจ้งช่าง.
export function formatIncidentMessage(incident, target, kind, { baseUrl, timezone = 'Asia/Bangkok', now, note, by, bounds } = {}) {
  const tz = timezone;
  const direction = incident.type === 'temp_out_of_range' ? tempDirection(incident, bounds) : null;
  const detail = { ...(incident.detail ?? {}), ...(direction ? { direction } : {}) };
  const base = typeTitle(incident.type, detail);
  const recovered = kind === 'recovered';
  const mark = kind === 'reminder' ? ' (ยังไม่แก้ไข)' : kind === 'reopened' ? ' (หลุดอีกครั้ง)' : '';
  const title = recovered ? recoveredTitle(incident.type, detail) : kind === 'technician_requested' ? technicianTitle(incident.type, detail) : `${base}${mark}`;
  const lines = [`${typeIcon(incident, kind, direction)} ${title}`, ...whereLines(incident, target)];
  const at = (ms) => formatThaiDateTimeTh(ms, tz);
  const closedAt = incident.closed_at ?? now ?? incident.opened_at;

  if (incident.type === 'gateway_offline' || incident.type === 'sensor_offline') {
    const fact = (f) => f && lines.push(`${f.label}: ${f.value}`);
    if (incident.type === 'gateway_offline' && !recovered) fact(impactFact(target));
    // the outage runs to now for a reminder / the technician message, to the close time once it is over, and the silence measured at opening otherwise
    const endAt = recovered ? closedAt : kind === 'reminder' || kind === 'technician_requested' ? (now ?? incident.opened_at) : null;
    fact(offlineFact(incident, { ended: recovered, endAt, timezone: tz }));
    if (!recovered && kind !== 'technician_requested') lines.push(`ควรตรวจ: ${checkHintText(incident)}`);
  } else if (incident.type === 'temp_out_of_range') {
    const v = incident.trigger_value;
    if (recovered) {
      const clear = incident.detail?.clearValue;
      lines.push(typeof clear === 'number' ? `อุณหภูมิตอนนี้: ${tempWithRange(clear, bounds)}`
        : v != null ? `อุณหภูมิตอนเปิด: ${tempWithRange(v, bounds)}` : 'อุณหภูมิ: -');
      const over = overRangeText({ direction, openedAt: incident.opened_at, closedAt, peak: incident.peak ?? null, timezone: tz });
      if (over) lines.push(`${OVER_LABEL[direction] ?? 'อยู่นอกเกณฑ์นาน'}: ${over}`);
    } else {
      lines.push(`อุณหภูมิ: ${tempWithRange(v, bounds) ?? '-'}`, `เริ่ม: ${at(incident.opened_at)}`);
    }
  } else if (incident.type === 'low_battery') {
    const clear = incident.detail?.clearValue;
    if (recovered) lines.push(typeof clear === 'number' ? `แบตเตอรี่ตอนนี้: ${Math.round(clear)}%` : `แบตเหลือตอนเปิด: ${incident.trigger_value != null ? `${Math.round(incident.trigger_value)}%` : '-'}`);
    else lines.push(`แบตเหลือ: ${incident.trigger_value != null ? `${Math.round(incident.trigger_value)}%` : '-'}`);
    if (!recovered && kind !== 'technician_requested') lines.push(`ควรตรวจ: ${checkHintText(incident)}`);
  } else if (isAcRule(incident.type)) {
    // AC units have no sensor of their own: the value is always an estimate from nearby sensors (never a confidence %)
    if (recovered) {
      const dur = formatDurationTh((closedAt - incident.opened_at) / 1000);
      if (dur) lines.push(`ผิดปกตินาน: ${dur} (${timeSpanText(incident.opened_at, closedAt, tz)})`);
    } else {
      const v = incident.trigger_value;
      lines.push(v === null || v === undefined ? 'ค่าประมาณ: ~ ข้อมูลไม่พอ' : `ค่าประมาณ: ~${Number(v).toFixed(1)} °C (จากเซนเซอร์ใกล้เคียง)`, `เริ่ม: ${at(incident.opened_at)}`);
      if (kind !== 'technician_requested') lines.push(`ควรตรวจ: ${checkHintText(incident)}`);
    }
  }
  if (kind === 'technician_requested') {
    if (by) lines.push(`โดย: ${by}`);
    if (note) lines.push(`หมายเหตุ: ${note}`);
  }
  lines.push(linkTo(baseUrl, incident));
  return lines.join('\n');
}
