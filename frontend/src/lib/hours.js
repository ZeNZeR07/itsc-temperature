// Per-weekday opening hours of a centre. API shape: [{ weekday: 1..7 (1 = Monday), open_time, close_time }];
// a weekday that is not listed is closed. The editor works on 7 rows: { weekday, open, open_time, close_time }.

export const WEEKDAYS = [
  { weekday: 1, name: 'จันทร์', short: 'จ.' },
  { weekday: 2, name: 'อังคาร', short: 'อ.' },
  { weekday: 3, name: 'พุธ', short: 'พ.' },
  { weekday: 4, name: 'พฤหัสบดี', short: 'พฤ.' },
  { weekday: 5, name: 'ศุกร์', short: 'ศ.' },
  { weekday: 6, name: 'เสาร์', short: 'ส.' },
  { weekday: 7, name: 'อาทิตย์', short: 'อา.' },
];

export const DEFAULT_HOURS = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_time: '08:00', close_time: '20:00' }));

const FALLBACK = { open_time: '08:00', close_time: '17:00' };

export function toRows(hours = []) {
  const byDay = new Map((hours ?? []).map((h) => [Number(h.weekday), h]));
  // A closed day keeps sensible times ready for when the admin switches it on.
  const template = hours?.[0] ?? FALLBACK;
  return WEEKDAYS.map(({ weekday }) => {
    const h = byDay.get(weekday);
    return h
      ? { weekday, open: true, open_time: h.open_time, close_time: h.close_time }
      : { weekday, open: false, open_time: template.open_time, close_time: template.close_time };
  });
}

export function fromRows(rows) {
  return rows.filter((r) => r.open).map(({ weekday, open_time, close_time }) => ({ weekday, open_time, close_time }));
}

// { [weekday]: Thai message } for open rows with missing or reversed times.
export function validateRows(rows) {
  const errors = {};
  for (const r of rows) {
    if (!r.open) continue;
    if (!r.open_time || !r.close_time) errors[r.weekday] = 'กรุณาใส่เวลาเปิดและเวลาปิด';
    else if (r.close_time <= r.open_time) errors[r.weekday] = 'เวลาปิดต้องหลังเวลาเปิด';
  }
  return errors;
}

// Copies one row's times onto every day that is switched on (วันทำการ).
export function copyToOpenDays(rows, weekday) {
  const src = rows.find((r) => r.weekday === weekday);
  if (!src) return rows;
  return rows.map((r) => (r.open ? { ...r, open_time: src.open_time, close_time: src.close_time } : r));
}

// Short Thai summary, consecutive days with the same times grouped: "จ.–ศ. 08:00–20:00 · ส. 09:00–13:00 · อา. ปิด".
export function summarizeHours(hours) {
  const rows = toRows(hours);
  const key = (r) => (r.open ? `${r.open_time}–${r.close_time}` : 'ปิด');
  const parts = [];
  let start = 0;
  for (let i = 1; i <= rows.length; i++) {
    if (i === rows.length || key(rows[i]) !== key(rows[start])) {
      const a = WEEKDAYS[start].short;
      const b = WEEKDAYS[i - 1].short;
      parts.push(`${i - 1 === start ? a : `${a}–${b}`} ${key(rows[start])}`);
      start = i;
    }
  }
  return parts.join(' · ');
}
