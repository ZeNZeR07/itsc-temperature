// MAC addresses are stored as 12 lower-case hex digits (spec §3.1). Admins may type them with ':' or '-'
// separators (every two digits) or none at all.
const SEPARATED = /^[0-9a-f]{2}([:-])[0-9a-f]{2}(\1[0-9a-f]{2}){4}$/;
const BARE = /^[0-9a-f]{12}$/;

export function normalizeMac(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (BARE.test(v)) return v;
  if (SEPARATED.test(v)) return v.replace(/[:-]/g, '');
  return null;
}

// 'a4c1384167e1' -> 'a4:c1:38:41:67:e1'; anything else is returned unchanged.
export function formatMac(mac) {
  return typeof mac === 'string' && BARE.test(mac) ? mac.match(/../g).join(':') : mac;
}
