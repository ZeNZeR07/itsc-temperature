import { NO_DATA, formatTemp } from '../lib/format.js';
import { NEVER_REPORTED } from '../lib/sensorStatusText.js';
import { isSimulated } from '../lib/mac.js';
import { acEstimateText, hasNoEstimate } from './acLabel.js';
import { acKindText } from './acKind.js';

// Cards for the phone layout: every sensor (with coordinates) and AC on the plan, sorted left → right.
// tone: ok | bad | off (drives the colour; the status text always says the same thing in words).
function sensorCard(s) {
  if (s.state === 'disabled') {
    return { key: `sensor-${s.sensorId}`, kind: 'sensor', id: s.sensorId, x_m: s.x_m, title: s.name, simulated: isSimulated(s), subtitle: null, value: 'ปิดใช้', status: 'ปิดใช้', reason: null, tone: 'off', draft: !!s.draft, kindText: null };
  }
  const never = s.neverReported === true;
  const offline = !s.online;
  const out = !offline && s.inRange === false;
  return {
    key: `sensor-${s.sensorId}`,
    kind: 'sensor',
    id: s.sensorId,
    x_m: s.x_m,
    title: s.name,
    simulated: isSimulated(s),
    subtitle: null,
    value: never ? NEVER_REPORTED : offline ? 'ออฟไลน์' : formatTemp(s.temp ?? null),
    status: never ? NEVER_REPORTED : offline ? 'ออฟไลน์' : out ? 'นอกเกณฑ์' : s.inRange ? 'ในเกณฑ์' : NO_DATA,
    reason: null,
    tone: offline ? 'off' : out ? 'bad' : s.inRange ? 'ok' : 'off',
    draft: !!s.draft,
    kindText: null,
  };
}

function acCard(a, { tMin, tMax, noDataReason }) {
  const value = acEstimateText(a);
  const none = hasNoEstimate(a);
  const notEnough = !none && a.enough === false;
  let status;
  let tone;
  if (none) {
    status = null; // the value already says it; a second 'ไม่มีข้อมูล' under it is noise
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
  // the long reason is its own field (shown on its own line), so the value column stays narrow
  const reason = none && noDataReason ? noDataReason : null;
  return { key: `ac-${a.id}`, kind: 'ac', id: a.id, x_m: a.x_m, title: a.code, subtitle: a.name ?? null, value, status, reason, tone, draft: !!a.draft, kindText: acKindText(a) };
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
