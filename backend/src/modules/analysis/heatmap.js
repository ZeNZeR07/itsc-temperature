import { idw } from './idw.js';

// Row-major grid of IDW values sampled at cell centres; null when there are no points.
export function heatmapGrid(points, { width_m, depth_m, cell = 0.25, power = 2 }) {
  const cols = Math.ceil(width_m / cell);
  const rows = Math.ceil(depth_m / cell);
  const values = new Array(cols * rows).fill(null);
  if (points.length) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const v = idw(points, { x: Math.min((c + 0.5) * cell, width_m), y: Math.min((r + 0.5) * cell, depth_m) }, power);
        values[r * cols + c] = v === null ? null : Math.round(v * 100) / 100;
      }
    }
  }
  return { cols, rows, cell, values };
}
