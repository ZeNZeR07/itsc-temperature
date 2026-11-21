import {
  typeTitle, recoveredTitle, technicianTitle, FLAP_TITLE, formatDurationTh, tempDirection, tempWithRange, overRangeText, OVER_LABEL,
  formatThaiDateTimeTh, formatThaiTimeTh, timeSpanText,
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

// "N นาที (…)" with the minutes left out when nothing measurable is known yet
const secText = (sec) => (sec != null && Math.round(sec) > 0 ? formatDurationTh(sec) : null);

// A gateway has no centre: "Gateway: <name> (<topic>)", or just the name when it equals the topic.
function gatewayLine(target, incident) {
  const name = target?.name ?? incident.detail?.topic ?? '-';
  const topic = target?.topic ?? incident.detail?.topic;
  return `Gateway: ${topic && topic !== name ? `${name} (${topic})` : name}`;
}

// What a gateway outage takes with it: "เซนเซอร์ 3 ตัวในศูนย์ X" / "เซนเซอร์ 5 ตัวใน 2 ศูนย์ (A, B)".
function impactLine(target) {
  const n = target?.impact?.sensors;
  if (!(n > 0)) return null;
  const rooms = target.impact.rooms ?? [];
  const where = rooms.length === 1 ? `ในศูนย์ ${rooms[0]}` : rooms.length > 1 ? `ใน ${rooms.length} ศูนย์ (${rooms.join(', ')})` : '';
  return `ผลกระทบ: เซนเซอร์ ${n} ตัว${where} จะไม่มีข้อมูลจนกว่า gateway กลับมา`;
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
  const never = incident.detail?.neverReported === true;
  const closedAt = incident.closed_at ?? now ?? incident.opened_at;

  if (incident.type === 'gateway_offline' || incident.type === 'sensor_offline') {
    if (incident.type === 'gateway_offline' && !recovered) {
      const impact = impactLine(target);
      if (impact) lines.push(impact);
    }
    const sec = offlineSeconds(incident, kind, now);
    const dur = secText(sec);
    const since = typeof incident.detail?.offlineSince === 'number' ? incident.detail.offlineSince : (sec != null ? (recovered ? closedAt : (now ?? incident.opened_at)) - sec * 1000 : null);
    const gw = incident.type === 'gateway_offline';
    if (recovered) {
      if (dur) lines.push(`${never ? 'ใช้เวลา' : gw ? 'ขาดไป' : 'ขาดหายไป'}: ${dur}${since != null ? ` (${timeSpanText(since, closedAt, tz)})` : ''}`);
    } else if (never) {
      if (dur) lines.push(`ยังไม่เคยส่งข้อมูลมา: ${dur}${since != null ? ` (นับจาก ${formatThaiTimeTh(since, tz)})` : ''}`);
    } else if (dur) {
      lines.push(`${gw ? 'ไม่ได้รับสัญญาณมา' : 'ไม่ได้รับข้อมูลมา'}: ${dur}${since != null ? ` (${gw ? 'ล่าสุด' : 'ค่าล่าสุด'} ${formatThaiTimeTh(since, tz)})` : ''}`);
    } else if (since != null) {
      lines.push(`${gw ? 'สัญญาณล่าสุด' : 'ค่าล่าสุด'}: ${formatThaiTimeTh(since, tz)}`);
    }
    if (!recovered && kind !== 'technician_requested') {
      lines.push(gw ? 'ควรตรวจ: ปลั๊กไฟของ gateway และ Wi-Fi/hotspot ของเครื่อง server'
        : never ? 'ควรตรวจ: ใส่ถ่านเซนเซอร์แล้วหรือยัง และเซนเซอร์อยู่ใกล้ gateway หรือไม่'
          : 'ควรตรวจ: ถ่านเซนเซอร์ หรือเซนเซอร์อยู่ไกล gateway เกินไป');
    }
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
    if (!recovered && kind !== 'technician_requested') lines.push('ควรตรวจ: เปลี่ยนถ่าน (CR2032)');
  } else if (isAcRule(incident.type)) {
    // AC units have no sensor of their own: the value is always an estimate from nearby sensors (never a confidence %)
    if (recovered) {
      const dur = formatDurationTh((closedAt - incident.opened_at) / 1000);
      if (dur) lines.push(`ผิดปกตินาน: ${dur} (${timeSpanText(incident.opened_at, closedAt, tz)})`);
    } else {
      const v = incident.trigger_value;
      lines.push(v === null || v === undefined ? 'ค่าประมาณ: ~ ข้อมูลไม่พอ' : `ค่าประมาณ: ~${Number(v).toFixed(1)} °C (จากเซนเซอร์ใกล้เคียง)`, `เริ่ม: ${at(incident.opened_at)}`);
      if (kind !== 'technician_requested') lines.push('ควรตรวจ: ล้างแผ่นกรองแอร์ หรือแจ้งช่างแอร์');
    }
  }
  if (kind === 'technician_requested') {
    if (by) lines.push(`โดย: ${by}`);
    if (note) lines.push(`หมายเหตุ: ${note}`);
  }
  lines.push(linkTo(baseUrl, incident));
  return lines.join('\n');
}
