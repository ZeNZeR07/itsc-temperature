// One Thai vocabulary for incidents + one duration wording, used by the browser (incidents pages, dashboard), the Telegram texts
// and the PDF/CSV reports — so the same incident type / state / duration never reads two ways.

export const TYPE_TITLE = {
  // generic category (filters, the rules page); a real incident has a direction: TEMP_TITLE below
  temp_out_of_range: 'อุณหภูมินอกเกณฑ์',
  sensor_offline: 'เซนเซอร์ไม่ส่งข้อมูล',
  gateway_offline: 'Gateway ขาดการเชื่อมต่อ',
  low_battery: 'แบตเตอรี่เซนเซอร์ใกล้หมด',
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

// A sensor that never sent anything is not "stopped sending": its incident has its own title (pass the incident's `detail`).
export const NEVER_REPORTED_TITLE = 'เซนเซอร์ยังไม่เคยส่งข้อมูล';
// A temperature incident says WHICH side of the limits it is on (detail.direction 'high' | 'low').
export const TEMP_TITLE = { high: 'อุณหภูมิเกินเกณฑ์', low: 'อุณหภูมิต่ำกว่าเกณฑ์' };
export const typeTitle = (t, detail) => {
  if (t === 'sensor_offline' && detail?.neverReported === true) return NEVER_REPORTED_TITLE;
  if (t === 'temp_out_of_range' && TEMP_TITLE[detail?.direction]) return TEMP_TITLE[detail.direction];
  return TYPE_TITLE[t] ?? t;
};

// Headings of the "it is fine again" message, of the technician message and of the merged flap message.
const RECOVERED_TITLE = {
  temp_out_of_range: 'อุณหภูมิกลับเข้าเกณฑ์แล้ว',
  sensor_offline: 'เซนเซอร์กลับมาส่งข้อมูลแล้ว',
  gateway_offline: 'Gateway กลับมาเชื่อมต่อแล้ว',
  low_battery: 'แบตเตอรี่เซนเซอร์กลับมาปกติแล้ว',
};
export const recoveredTitle = (t, detail) => {
  // "back to normal: sensor never reported" would contradict itself: the sensor has just sent data
  if (t === 'sensor_offline' && detail?.neverReported === true) return 'เซนเซอร์เริ่มส่งข้อมูลแล้ว';
  return RECOVERED_TITLE[t] ?? `${typeTitle(t, detail)} — กลับสู่ปกติแล้ว`;
};
export const technicianTitle = (t, detail) => `แจ้งช่างแล้ว: ${typeTitle(t, detail)}`;
export const FLAP_TITLE = 'สัญญาณไม่นิ่ง';

// Which side of the limits an incident is on: stored when it opened; older incidents are told apart by the value that opened them.
export function tempDirection(incident, { min, max } = {}) {
  const d = incident?.detail?.direction;
  if (d === 'high' || d === 'low') return d;
  const v = incident?.trigger_value;
  if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isFinite(min) || !Number.isFinite(max)) return null;
  return v > max ? 'high' : v < min ? 'low' : null;
}

// ---- Thai dates / times: '21 พ.ย. 2569 12:33 น.' (Asia/Bangkok, Buddhist year) — the same on the web and in Telegram ----
const MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
function bkkParts(ms, timezone = 'Asia/Bangkok') {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), hh: p.hour, mm: p.minute };
}
export const formatThaiTimeTh = (ms, tz) => { const p = bkkParts(ms, tz); return `${p.hh}:${p.mm} น.`; };
export const formatThaiDateTh = (ms, tz) => { const p = bkkParts(ms, tz); return `${p.d} ${MONTHS_SHORT[p.m - 1]} ${p.y + 543}`; };
export const formatThaiDateTimeTh = (ms, tz) => `${formatThaiDateTh(ms, tz)} ${formatThaiTimeTh(ms, tz)}`;
const sameDay = (a, b, tz) => { const x = bkkParts(a, tz); const y = bkkParts(b, tz); return x.y === y.y && x.m === y.m && x.d === y.d; };
// '12:33–12:56 น.'; across midnight '21 พ.ย. 23:50 – 22 พ.ย. 00:10 น.'
export function timeSpanText(from, to, tz) {
  if (sameDay(from, to, tz)) return `${formatThaiTimeTh(from, tz).replace(' น.', '')}–${formatThaiTimeTh(to, tz)}`;
  const part = (ms) => { const p = bkkParts(ms, tz); return `${p.d} ${MONTHS_SHORT[p.m - 1]} ${p.hh}:${p.mm}`; };
  return `${part(from)} – ${part(to)} น.`;
}

// ---- temperature wording shared by the incident page and the Telegram messages ----
const fmt1 = (v) => Number(v).toFixed(1);
export const rangeText = (min, max) => `เกณฑ์ ${fmt1(min)}–${fmt1(max)} °C`;
// '26.1 °C (เกณฑ์ 18.0–26.0 °C)' — the limits come from the settings; without them just the value
export function tempWithRange(v, bounds) {
  if (v === null || v === undefined || Number.isNaN(v)) return null;
  return Number.isFinite(bounds?.min) && Number.isFinite(bounds?.max) ? `${fmt1(v)} °C (${rangeText(bounds.min, bounds.max)})` : `${fmt1(v)} °C`;
}
export const OVER_LABEL = { high: 'เกินเกณฑ์นาน', low: 'ต่ำกว่าเกณฑ์นาน' };
// '23 นาที (12:33–12:56 น.) · สูงสุด 26.4 °C' — peak = { max, min } of the minute averages over the incident (null = unknown)
export function overRangeText({ direction, openedAt, closedAt, peak, timezone }) {
  const dur = formatDurationTh((closedAt - openedAt) / 1000);
  if (dur === null) return null;
  const extreme = direction === 'low' ? (peak?.min != null ? `ต่ำสุด ${fmt1(peak.min)} °C` : null) : (peak?.max != null ? `สูงสุด ${fmt1(peak.max)} °C` : null);
  return `${dur} (${timeSpanText(openedAt, closedAt, timezone)})${extreme ? ` · ${extreme}` : ''}`;
}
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

// The only wording for "how long has / had the target been offline", on every surface, in two forms:
//   still offline -> 'ออฟไลน์มาแล้ว 6 วัน 8 ชม.'     back online / closed -> 'ออฟไลน์นาน 5 นาที'
// ("มาแล้ว" reads as "and still is", so it is never used for an outage that has ended).
// A sensor that never sent anything (`never`) reads 'ยังไม่เคยส่งข้อมูลมาแล้ว 20 นาที' / 'ยังไม่เคยส่งข้อมูลนาน 4 นาที' instead.
export const offlineForText = (sec, { ended = false, never = false } = {}) => {
  const d = formatDurationTh(sec);
  if (d === null) return null;
  if (never) return ended ? `ยังไม่เคยส่งข้อมูลนาน ${d}` : `ยังไม่เคยส่งข้อมูลมาแล้ว ${d}`;
  return ended ? `ออฟไลน์นาน ${d}` : `ออฟไลน์มาแล้ว ${d}`;
};

// ---- offline / gateway facts, one builder for the Telegram message AND the incident page / list ----
// Each returns { label, value } (the Telegram line is `${label}: ${value}`; the web shows the pair in its own cells) or null.

// Seconds the target has been (endAt = null: the silence measured when the incident opened) or was offline until `endAt`.
export function offlineSecondsAt(incident, endAt) {
  const since = incident.detail?.offlineSince;
  if (endAt != null && typeof since === 'number') return Math.max(0, (endAt - since) / 1000);
  if (incident.trigger_value === null || incident.trigger_value === undefined) return null;
  // no recorded outage start (opened before it was stored): measured silence + the time the incident has been open
  return endAt == null ? incident.trigger_value : incident.trigger_value + Math.max(0, (endAt - incident.opened_at) / 1000);
}

// ended = the outage is over (value = how long it lasted); otherwise it is still going and runs to `endAt` (= now).
// endAt === null (the message of the very moment the incident opened) uses the silence measured then.
export function offlineFact(incident, { ended = false, endAt = null, timezone } = {}) {
  const gw = incident.type === 'gateway_offline';
  const never = incident.detail?.neverReported === true;
  const sec = offlineSecondsAt(incident, endAt);
  const dur = sec != null && Math.round(sec) > 0 ? formatDurationTh(sec) : null;
  const stop = endAt ?? incident.opened_at;
  const recordedSince = incident.detail?.offlineSince;
  const since = typeof recordedSince === 'number' ? recordedSince : (sec != null ? stop - sec * 1000 : null);
  // the last-seen time is a clock time today and a full date when the outage started on an earlier day
  const sinceText = (ms) => (sameDay(ms, stop, timezone) ? formatThaiTimeTh(ms, timezone) : formatThaiDateTimeTh(ms, timezone));
  if (ended) {
    if (!dur) return null;
    return { label: never ? 'ใช้เวลา' : gw ? 'ขาดไป' : 'ขาดหายไป', value: `${dur}${since != null ? ` (${timeSpanText(since, stop, timezone)})` : ''}` };
  }
  if (never) return dur ? { label: 'ยังไม่เคยส่งข้อมูลมา', value: `${dur}${since != null ? ` (นับจาก ${sinceText(since)})` : ''}` } : null;
  if (dur) return { label: gw ? 'ไม่ได้รับสัญญาณมา' : 'ไม่ได้รับข้อมูลมา', value: `${dur}${since != null ? ` (${gw ? 'ล่าสุด' : 'ค่าล่าสุด'} ${sinceText(since)})` : ''}` };
  return since != null ? { label: gw ? 'สัญญาณล่าสุด' : 'ค่าล่าสุด', value: sinceText(since) } : null;
}

// What a gateway outage takes with it: "เซนเซอร์ 3 ตัวในศูนย์ X จะไม่มีข้อมูลจนกว่า gateway กลับมา" (target.impact from the API).
export function impactFact(target) {
  const n = target?.impact?.sensors;
  if (!(n > 0)) return null;
  const rooms = target.impact.rooms ?? [];
  const where = rooms.length === 1 ? `ในศูนย์ ${rooms[0]}` : rooms.length > 1 ? `ใน ${rooms.length} ศูนย์ (${rooms.join(', ')})` : '';
  return { label: 'ผลกระทบ', value: `เซนเซอร์ ${n} ตัว${where} จะไม่มีข้อมูลจนกว่า gateway กลับมา` };
}

// "ควรตรวจ: …" — what to look at first, for the incident types that have an obvious answer (null for the others).
export function checkHintText(incident) {
  switch (incident.type) {
    case 'gateway_offline': return 'ปลั๊กไฟของ gateway และ Wi-Fi/hotspot ของเครื่อง server';
    case 'sensor_offline': return incident.detail?.neverReported === true
      ? 'ใส่ถ่านเซนเซอร์แล้วหรือยัง และเซนเซอร์อยู่ใกล้ gateway หรือไม่'
      : 'ถ่านเซนเซอร์ หรือเซนเซอร์อยู่ไกล gateway เกินไป';
    case 'low_battery': return 'เปลี่ยนถ่าน (CR2032)';
    case 'ac_zone_hotter': case 'ac_baseline_dev': case 'ac_slow_cooldown': return 'ล้างแผ่นกรองแอร์ หรือแจ้งช่างแอร์';
    default: return null;
  }
}
