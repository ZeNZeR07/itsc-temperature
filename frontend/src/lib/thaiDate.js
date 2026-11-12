// Thai calendar helpers for the date pickers. Dates travel as 'YYYY-MM-DD' strings (Gregorian, Asia/Bangkok calendar day);
// only the display uses the Buddhist year. All day arithmetic is done in UTC on the plain y/m/d so the browser's own time zone never matters.
export const TZ = 'Asia/Bangkok';
const BKK_OFFSET = '+07:00';

export const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];
export const THAI_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export const THAI_WEEKDAYS_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

export const toBuddhistYear = (ce) => ce + 543;
export const toGregorianYear = (be) => be - 543;

const pad = (n, w = 2) => String(n).padStart(w, '0');
export const toYmd = (y, m, d) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;

export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// {y, m, d} for a real calendar date, else null.
export function parseYmd(s) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? ''));
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

// '9 พ.ย. 2569' — '' when there is no (valid) date.
export function formatThaiDate(s) {
  const p = parseYmd(s);
  return p ? `${p.d} ${THAI_MONTHS_SHORT[p.m - 1]} ${toBuddhistYear(p.y)}` : '';
}

// Asia/Bangkok calendar day of an instant.
export function bkkYmd(ms) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
}
export const todayYmd = (now = Date.now()) => bkkYmd(now);

export function addDaysYmd(s, days) {
  const p = parseYmd(s);
  if (!p) return '';
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
  return toYmd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

// First / last millisecond of that Bangkok day (NaN when the date is empty or invalid).
export const dayStartMs = (s) => (parseYmd(s) ? Date.parse(`${s}T00:00:00.000${BKK_OFFSET}`) : NaN);
export const dayEndMs = (s) => (parseYmd(s) ? Date.parse(`${s}T23:59:59.999${BKK_OFFSET}`) : NaN);

// Weeks (Sunday first) of a month; each week has 7 cells, null = outside the month.
export function monthGrid(y, m) {
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth(y, m) }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}
