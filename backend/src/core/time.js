// Business-time helpers. Asia/Bangkok is UTC+7 with no DST; other zones fall back to Intl.
const BANGKOK_OFFSET_MS = 7 * 3600 * 1000;

export function zonedParts(ms, timezone = 'Asia/Bangkok') {
  let d;
  if (timezone === 'Asia/Bangkok') {
    d = new Date(ms + BANGKOK_OFFSET_MS);
    return {
      year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
      hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(),
      weekday: d.getUTCDay() === 0 ? 7 : d.getUTCDay(), // 1=Mon..7=Sun
    };
  }
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
  });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const wd = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[p.weekday];
  return { year: +p.year, month: +p.month, day: +p.day, hour: +p.hour, minute: +p.minute, second: +p.second, weekday: wd };
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

// 'YYYYMMDD-HHmmss' in business time (for file names).
export function stampName(ms, timezone) {
  const p = zonedParts(ms, timezone);
  return `${p.year}${pad(p.month)}${pad(p.day)}-${pad(p.hour)}${pad(p.minute)}${pad(p.second)}`;
}

// Epoch ms of local midnight for the business day containing `ms` (Asia/Bangkok only).
export function startOfBusinessDay(ms) {
  return Math.floor((ms + BANGKOK_OFFSET_MS) / 86400000) * 86400000 - BANGKOK_OFFSET_MS;
}

// Minutes since local midnight.
export function minuteOfDay(ms, timezone) {
  const p = zonedParts(ms, timezone);
  return p.hour * 60 + p.minute;
}

export function parseHHMM(s) {
  const m = /^(\d{2}):(\d{2})$/.exec(s ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
