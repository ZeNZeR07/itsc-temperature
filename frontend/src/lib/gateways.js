// Shared by the system status card and the /admin/gateways page, so a gateway looks the same everywhere.

// same rule as the server (Tasmota Topic = MQTT username)
export const TOPIC_RE = /^[A-Za-z0-9_-]{1,64}$/;

export const gwLabel = (g) => (g.name && g.name !== g.topic ? g.name : g.topic);

// Added by an admin but never heard from yet: waiting for installation, not a fault.
export const isPending = (g) => g.last_seen == null && !g.online;

// Offline gateways first (they need attention), then the ones waiting for installation, then online; by name inside each group.
const rank = (g) => (g.online ? 2 : isPending(g) ? 1 : 0);
export function sortGateways(list) {
  return [...list].sort((a, b) => rank(a) - rank(b) || gwLabel(a).localeCompare(gwLabel(b), 'th'));
}

// 'เมื่อสักครู่' / '12 นาทีก่อน' / '3 ชม.ก่อน' / '2 วันก่อน' — short form for compact lists.
export function shortAgo(ms, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'เมื่อสักครู่';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} นาทีก่อน`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} ชม.ก่อน`;
  return `${Math.floor(h / 24)} วันก่อน`;
}
