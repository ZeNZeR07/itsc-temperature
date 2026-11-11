import { formatDuration } from './format.js';
import { sensorStatus } from '../dashboard/SensorCard.jsx';
import { NEVER_REPORTED } from './sensorStatusText.js';

const DAY = 86_400_000;

// How old the newest reading is: whole days once it is a day or more ("6 วัน"), else the shared duration wording ("4 นาที").
function staleText(ageMs) {
  return ageMs >= DAY ? `${Math.floor(ageMs / DAY)} วัน` : formatDuration(ageMs / 1000);
}

// One sentence for the top of the overview (worst first), e.g. "ศูนย์ปกติ" / "1 เซนเซอร์นอกเกณฑ์ · 1 เซนเซอร์ออฟไลน์" /
// "ทุกเซนเซอร์ออฟไลน์ · ข้อมูลเก่า 6 วัน". `sensors` = /api/readings/latest rows. Returns null when the centre has no sensors.
// `openIncidents` = open + แจ้งช่างแล้ว in the centre: with every sensor fine but incidents still open the bar must not say
// "ศูนย์ปกติ" (yellow, counted); null = not loaded yet (no premature all-clear); undefined = ignore incidents.
export function centreStatus(sensors, now = Date.now(), openIncidents = undefined) {
  const list = sensors ?? [];
  const incidentsBar = { tone: 'warning', text: `เหตุการณ์ยังไม่ปิด ${openIncidents} รายการ`, problems: true };
  if (list.length === 0) return openIncidents > 0 ? incidentsBar : null;
  const out = list.filter((s) => sensorStatus(s) === 'out').length;
  const offline = list.filter((s) => sensorStatus(s) === 'offline');
  const fresh = list.filter((s) => sensorStatus(s) === 'never'); // just added, nothing heard yet: counted apart, not a fault
  if (out === 0 && offline.length === 0 && fresh.length === 0) {
    if (openIncidents > 0) return incidentsBar;
    return openIncidents === null ? null : { tone: 'ok', text: 'ศูนย์ปกติ', problems: false };
  }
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
  if (fresh.length > 0) parts.push(`${fresh.length} เซนเซอร์${NEVER_REPORTED}`);
  if (out === 0 && offline.length === 0) return { tone: 'never', text: parts.join(' · '), problems: openIncidents > 0 };
  return { tone: out > 0 ? 'danger' : 'offline', text: parts.join(' · '), problems: true };
}
