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
