// "Is the centre open?" for the charts — the same logic as the backend (backend/src/modules/devices/hours.js, openWindows):
// hours = [{ weekday: 1..7 (ISO, 1 = Monday), open_time: 'HH:MM', close_time: 'HH:MM' }], a weekday without a row is closed,
// no rows at all = open 24 h. Times are Asia/Bangkok wall-clock (UTC+7, no DST). A test keeps the two in step.
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const BANGKOK_OFFSET = 7 * HOUR;

const toMinutes = (hhmm) => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

// The open stretches of [from, to] clipped to the period, oldest first. No hours = the whole period.
export function openSpans(hours, from, to) {
  if (!(to > from)) return [];
  if (!hours || hours.length === 0) return [{ from, to }];
  const out = [];
  for (let probe = from; probe < to + DAY; probe += DAY) {
    const local = probe + BANGKOK_OFFSET;
    const weekday = new Date(local).getUTCDay() || 7;
    const row = hours.find((h) => Number(h.weekday) === weekday);
    const open = row ? toMinutes(row.open_time) : null;
    const close = row ? toMinutes(row.close_time) : null;
    if (open === null || close === null) continue;
    const midnight = Math.floor(local / DAY) * DAY - BANGKOK_OFFSET;
    const a = Math.max(midnight + open * MIN, from);
    const b = Math.min(midnight + close * MIN, to);
    if (b > a && !out.some((o) => o.from === a)) out.push({ from: a, to: b });
  }
  return out.sort((x, y) => x.from - y.from);
}

// The times inside [from, to] when the centre is closed. A centre without hours is never closed.
export function closedSpans(hours, from, to) {
  if (!hours || hours.length === 0 || !(to > from)) return [];
  const out = [];
  let cursor = from;
  for (const w of openSpans(hours, from, to)) {
    if (w.from > cursor) out.push({ from: cursor, to: w.from });
    cursor = Math.max(cursor, w.to);
  }
  if (cursor < to) out.push({ from: cursor, to });
  return out;
}
