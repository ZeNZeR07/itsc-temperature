const SNAP_DISTANCE_M = 0.3;

// Inverse-distance weighting. Returns null when there are no points; a point closer than
// SNAP_DISTANCE_M returns its own value directly (avoids a division blow-up).
export function idw(points, target, power = 2) {
  if (!points.length) return null;
  let num = 0;
  let den = 0;
  let nearest = null;
  for (const p of points) {
    const d = Math.hypot(p.x - target.x, p.y - target.y);
    if (d < SNAP_DISTANCE_M && (nearest === null || d < nearest.d)) nearest = { d, value: p.value };
    const w = 1 / Math.max(d, 1e-9) ** power;
    num += w * p.value;
    den += w;
  }
  return nearest ? nearest.value : num / den;
}

export function minDistance(points, target) {
  let m = Infinity;
  for (const p of points) m = Math.min(m, Math.hypot(p.x - target.x, p.y - target.y));
  return m;
}

export function confidence(dMin, scale = 6) {
  return Math.min(1, Math.max(0, 1 - dMin / scale));
}
