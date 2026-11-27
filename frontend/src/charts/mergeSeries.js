// History series ([{ sensorId, points: [{ ts, avg, min, max }] }]) of several detail levels → one series per sensor.
// `layers` go from the finest to the coarsest. The finest points are kept as they are; a coarser layer only fills what the
// finer ones do not cover (before their first / after their last point of that sensor), inside [from, to] — so a zoomed chart
// never shows a hole where only coarse data exists (raw rows are kept 30 days, the 1 minute / 1 hour ones for a year).
export function fillSeries(layers, from, to) {
  const ids = [];
  for (const layer of layers) for (const s of layer ?? []) if (!ids.includes(s.sensorId)) ids.push(s.sensorId);
  return ids.map((sensorId) => {
    let points = [];
    layers.forEach((layer, i) => {
      const pts = layer?.find((s) => s.sensorId === sensorId)?.points ?? [];
      if (i === 0) { points = pts.slice(); return; }
      const lo = points.length ? points[0].ts : Infinity;
      const hi = points.length ? points[points.length - 1].ts : -Infinity;
      const extra = pts.filter((p) => p.ts >= from && p.ts <= to && (p.ts < lo || p.ts > hi));
      if (extra.length) points = [...points, ...extra].sort((x, y) => x.ts - y.ts);
    });
    return { sensorId, points };
  });
}

// Does any sensor's data (in `series`) stop short of [from, to] by more than `tolerance` ms at either end?
export function hasEdgeGap(series, from, to, tolerance) {
  return (series ?? []).some((s) => {
    const pts = s.points ?? [];
    if (!pts.length) return false; // no data at all for that sensor: a finer layer has none either
    return pts[0].ts - from > tolerance || to - pts[pts.length - 1].ts > tolerance;
  });
}
