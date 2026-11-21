// Per-weekday opening hours of a centre (room_hours rows). Single source of truth for "is the centre open".
// hours: [{ weekday: 1..7 (ISO, 1=Mon), open_time: 'HH:MM', close_time: 'HH:MM' }]; a weekday without a row is closed.
// Times are local wall-clock in `timezone`; windows never cross midnight (open_time < close_time).
import { zonedParts, parseHHMM } from '../../core/time.js';

const MIN = 60000;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// { openMs, closeMs } of the local day containing atMs, or null when the centre is closed that weekday.
export function getOpenWindow(hours, atMs, timezone = 'Asia/Bangkok') {
  const p = zonedParts(atMs, timezone);
  const row = (hours ?? []).find((h) => Number(h.weekday) === p.weekday);
  if (!row) return null;
  const open = parseHHMM(row.open_time);
  const close = parseHHMM(row.close_time);
  if (open === null || close === null) return null;
  // Local midnight = atMs minus the local time of day (ignores a DST jump inside the day; Bangkok has none).
  const midnight = atMs - (((p.hour * 60 + p.minute) * 60 + p.second) * 1000) - (((atMs % 1000) + 1000) % 1000);
  return { openMs: midnight + open * MIN, closeMs: midnight + close * MIN };
}

export function isOpenAt(hours, atMs, timezone = 'Asia/Bangkok') {
  const w = getOpenWindow(hours, atMs, timezone);
  return !!w && atMs >= w.openMs && atMs < w.closeMs;
}

// Whole minutes since today's opening (negative before opening), or null when closed today.
export function minutesSinceOpen(hours, atMs, timezone = 'Asia/Bangkok') {
  const w = getOpenWindow(hours, atMs, timezone);
  return w ? Math.floor((atMs - w.openMs) / MIN) : null;
}

// The open stretches of [from, to) as [{ from, to }] (clipped to the period), oldest first. No hours at all = always open
// (the whole period), which keeps a centre without opening hours on a 24 h basis. Used to count data coverage only
// while the centre is open.
export function openWindows(hours, from, to, timezone = 'Asia/Bangkok') {
  if (!(to > from)) return [];
  if (!hours || hours.length === 0) return [{ from, to }];
  const out = [];
  // one probe per local day, the probe moved to noon so a window is found whatever the time of `from`
  let probe = from;
  while (probe < to + 24 * 3600_000) {
    const w = getOpenWindow(hours, probe, timezone);
    if (w) {
      const a = Math.max(w.openMs, from);
      const b = Math.min(w.closeMs, to);
      if (b > a && !out.some((o) => o.from === a)) out.push({ from: a, to: b });
    }
    probe += 24 * 3600_000;
  }
  return out.sort((x, y) => x.from - y.from);
}

// Whole minutes the centre is open inside [from, to).
export function openMinutesBetween(hours, from, to, timezone = 'Asia/Bangkok') {
  return openWindows(hours, from, to, timezone).reduce((a, w) => a + Math.floor((w.to - w.from) / MIN), 0);
}

// Returns null when valid, otherwise an error code. Used by the repo as a last line of defence.
export function validateHours(hours) {
  const seen = new Set();
  for (const h of hours) {
    if (!Number.isInteger(h.weekday) || h.weekday < 1 || h.weekday > 7) return 'invalid_weekday';
    if (seen.has(h.weekday)) return 'duplicate_weekday';
    seen.add(h.weekday);
    if (!HHMM_RE.test(h.open_time ?? '') || !HHMM_RE.test(h.close_time ?? '')) return 'invalid_time';
    if (h.close_time <= h.open_time) return 'close_before_open';
  }
  return null;
}
