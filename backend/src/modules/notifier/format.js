const ICONS = { opened: '🔴', reminder: '🔁', recovered: '🟢' };

const TITLES = {
  temp_out_of_range: 'อุณหภูมินอกเกณฑ์',
  sensor_offline: 'เซนเซอร์หยุดส่งข้อมูล',
  gateway_offline: 'Gateway ออฟไลน์',
  low_battery: 'แบตเตอรี่เซนเซอร์ต่ำ',
  ac_zone_hotter: 'โซนแอร์ร้อนกว่าโซนอื่น',
  ac_baseline_dev: 'โซนแอร์ผิดจากค่าปกติ',
  ac_slow_cooldown: 'ห้องเย็นช้าหลังเปิดแอร์',
};

const TARGET_LABELS = { sensor: 'เซนเซอร์', gateway: 'Gateway', ac: 'แอร์', ac_zone: 'โซนแอร์' };

const STATUS = { opened: 'เปิดอยู่', reminder: 'ยังไม่แก้ไข', recovered: 'กลับสู่ปกติ' };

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
    case 'sensor_offline':
    case 'gateway_offline': return `${Math.round(v)} วินาที`;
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

export function incidentTitle(type) {
  return TITLES[type] ?? type;
}

// incident: row from incidents service (detail already parsed); target: { name, roomName }.
export function formatIncidentMessage(incident, target, kind, { baseUrl, timezone = 'Asia/Bangkok', now } = {}) {
  const base = incidentTitle(incident.type);
  const title = kind === 'recovered' ? `กลับสู่ปกติ: ${base}` : base;
  const at = kind === 'recovered' ? (incident.closed_at ?? incident.opened_at)
    : kind === 'reminder' ? (now ?? incident.opened_at) : incident.opened_at;
  const targetName = incident.target_kind === 'ac_zone' && incident.detail?.codes ? incident.detail.codes : (target?.name ?? '-');
  const lines = [
    `${ICONS[kind] ?? ICONS.opened} ${title}`,
    `ห้อง: ${target?.roomName ?? '-'}`,
    `${TARGET_LABELS[incident.target_kind] ?? 'เป้าหมาย'}: ${targetName}`,
    isAcRule(incident.type) ? estimateLine(incident) : `ค่า: ${formatValue(incident)}`,
    `สถานะ: ${STATUS[kind] ?? STATUS.opened}`,
    `เวลา: ${formatThaiDateTime(at, timezone)}`,
  ];
  lines.push(`ดูรายละเอียด: ${baseUrl.replace(/\/$/, '')}/incidents/${incident.id}`);
  return lines.join('\n');
}
