import { formatDuration } from './format.js';
import { sensorStatus } from '../dashboard/SensorCard.jsx';

const DAY = 86_400_000;

// How old the newest reading is: whole days once it is a day or more ("6 วัน"), else the shared duration wording ("4 นาที").
function staleText(ageMs) {
  return ageMs >= DAY ? `${Math.floor(ageMs / DAY)} วัน` : formatDuration(ageMs / 1000);
}

// One sentence for the top of the overview (worst first), e.g. "ศูนย์ปกติ" / "1 เซนเซอร์นอกเกณฑ์ · 1 เซนเซอร์ออฟไลน์" /
// "ทุกเซนเซอร์ออฟไลน์ · ข้อมูลเก่า 6 วัน". `sensors` = /api/readings/latest rows. Returns null when the centre has no sensors.
export function centreStatus(sensors, now = Date.now()) {
  const list = sensors ?? [];
  if (list.length === 0) return null;
  const out = list.filter((s) => sensorStatus(s) === 'out').length;
  const offline = list.filter((s) => sensorStatus(s) === 'offline');
  if (out === 0 && offline.length === 0) return { tone: 'ok', text: 'ศูนย์ปกติ', problems: false };
  const parts = [];
  if (out > 0) parts.push(`${out} เซนเซอร์นอกเกณฑ์`);
  if (offline.length > 0) {
    const allOffline = offline.length === list.length;
    parts.push(allOffline && list.length > 1 ? 'ทุกเซนเซอร์ออฟไลน์' : `${offline.length} เซนเซอร์ออฟไลน์`);
    // nothing live at all: say how old the newest data is, that is what the reader needs to judge it
    if (allOffline) {
      const stamps = offline.map((s) => s.ts).filter((t) => typeof t === 'number');
      parts.push(stamps.length ? `ข้อมูลเก่า ${staleText(Math.max(0, now - Math.max(...stamps)))}` : 'ยังไม่เคยได้รับข้อมูล');
    }
  }
  return { tone: out > 0 ? 'danger' : 'offline', text: parts.join(' · '), problems: true };
}
