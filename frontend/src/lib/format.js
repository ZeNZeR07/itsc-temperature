const TZ = 'Asia/Bangkok';

export function formatTemp(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return 'ไม่มีข้อมูล';
  return `${Number(v).toFixed(1)} °C`;
}

// '3/11/2569 14:05' — Buddhist year, Asia/Bangkok.
export function formatDateTime(ms) {
  if (ms === null || ms === undefined) return 'ไม่มีข้อมูล';
  const parts = new Intl.DateTimeFormat('en-GB-u-ca-buddhist', {
    timeZone: TZ,
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${Number(get('day'))}/${Number(get('month'))}/${get('year')} ${get('hour')}:${get('minute')}`;
}

const ROLE_LABEL = { admin: 'admin', staff: 'เจ้าหน้าที่', viewer: 'ผู้เข้าชม' };
export function roleLabel(role) {
  return ROLE_LABEL[role] ?? role;
}
