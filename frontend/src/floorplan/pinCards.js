import { NO_DATA, formatTemp } from '../lib/format.js';
import { acEstimateText } from './acLabel.js';
import { acKindText } from './acKind.js';

// Cards for the phone layout: every sensor (with coordinates) and AC on the plan, sorted left → right.
// tone: ok | bad | off (drives the colour; the status text always says the same thing in words).
function sensorCard(s) {
  if (s.state === 'disabled') {
    return { key: `sensor-${s.sensorId}`, kind: 'sensor', id: s.sensorId, x_m: s.x_m, title: s.name, subtitle: null, value: 'ปิดใช้', status: 'ปิดใช้', tone: 'off', draft: !!s.draft, kindText: null };
  }
  const offline = !s.online;
  const out = !offline && s.inRange === false;
  return {
    key: `sensor-${s.sensorId}`,
    kind: 'sensor',
    id: s.sensorId,
    x_m: s.x_m,
    title: s.name,
    subtitle: null,
    value: offline ? 'ออฟไลน์' : formatTemp(s.temp ?? null),
    status: offline ? 'ออฟไลน์' : out ? 'นอกเกณฑ์' : s.inRange ? 'ในเกณฑ์' : NO_DATA,
    tone: offline ? 'off' : out ? 'bad' : s.inRange ? 'ok' : 'off',
    draft: !!s.draft,
    kindText: null,
  };
}

function acCard(a, { tMin, tMax, noDataReason }) {
  const value = acEstimateText(a, noDataReason);
  const none = a.est_temp === null || a.est_temp === undefined || Number.isNaN(a.est_temp);
  const notEnough = !none && a.enough === false;
  let status;
  let tone;
  if (none) {
    status = NO_DATA;
    tone = 'off';
  } else if (notEnough) {
    status = 'ข้อมูลไม่พอ';
    tone = 'off';
  } else if (a.est_temp < tMin || a.est_temp > tMax) {
    status = 'นอกเกณฑ์ (ค่าประมาณ)';
    tone = 'bad';
  } else {
    status = 'ในเกณฑ์ (ค่าประมาณ)';
    tone = 'ok';
  }
  return { key: `ac-${a.id}`, kind: 'ac', id: a.id, x_m: a.x_m, title: a.code, subtitle: a.name ?? null, value, status, tone, draft: !!a.draft, kindText: acKindText(a) };
}

export function buildPinCards({ acUnits = [], sensors = [], tMin, tMax, noDataReason = null }) {
  const cards = [
    ...acUnits.map((a) => acCard(a, { tMin, tMax, noDataReason })),
    ...sensors.filter((s) => s.x_m != null && s.y_m != null).map((s) => sensorCard(s)),
  ];
  return cards
    .sort((a, b) => a.x_m - b.x_m || (a.kind === b.kind ? a.id - b.id : a.kind === 'ac' ? -1 : 1))
    .map(({ x_m, ...card }) => card);
}
