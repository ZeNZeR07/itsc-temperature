// Blue -> green -> yellow -> orange across [tMin, tMax] (spec §7).
// Below tMin: deep blue. Above tMax: red.
const STOPS = [
  [0, [37, 99, 235]], // blue
  [0.34, [34, 197, 94]], // green
  [0.67, [250, 204, 21]], // yellow
  [1, [249, 115, 22]], // orange
];
const TOO_COLD = [30, 58, 138];
const TOO_HOT = [220, 38, 38];

export function heatRgb(t, tMin, tMax) {
  if (t < tMin) return TOO_COLD;
  if (t > tMax) return TOO_HOT;
  const span = tMax - tMin;
  const u = span > 0 ? (t - tMin) / span : 0;
  for (let i = 1; i < STOPS.length; i += 1) {
    const [u1, c1] = STOPS[i];
    if (u <= u1) {
      const [u0, c0] = STOPS[i - 1];
      const k = (u - u0) / (u1 - u0);
      return c0.map((v, j) => Math.round(v + (c1[j] - v) * k));
    }
  }
  return STOPS.at(-1)[1];
}

export function heatColor(t, tMin, tMax) {
  const [r, g, b] = heatRgb(t, tMin, tMax);
  return `rgb(${r}, ${g}, ${b})`;
}

// Paints the heatmap grid onto an offscreen canvas (null if there is no data or no canvas support).
export function gridToCanvas(grid, tMin, tMax, alpha = 0.55) {
  if (!grid || !grid.cols || !grid.rows) return null;
  const canvas = document.createElement('canvas');
  canvas.width = grid.cols;
  canvas.height = grid.rows;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(grid.cols, grid.rows);
  grid.values.forEach((v, i) => {
    if (v == null) return; // no data -> transparent
    const [r, g, b] = heatRgb(v, tMin, tMax);
    img.data.set([r, g, b, Math.round(alpha * 255)], i * 4);
  });
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function gridToDataUrl(grid, tMin, tMax, alpha) {
  return gridToCanvas(grid, tMin, tMax, alpha)?.toDataURL() ?? null;
}
