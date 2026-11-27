import { useMemo } from 'react';
import ZoomableChart from '../charts/ZoomableChart.jsx';
import { useChartZoom } from '../charts/useChartZoom.js';
import { rowsExtent } from '../charts/zoom.js';

const COLORS = ['#0284c7', '#16a34a', '#9333ea', '#ea580c', '#0d9488'];

function toRows(series) {
  const byTs = new Map();
  for (const s of series) {
    for (const p of s.points) {
      const row = byTs.get(p.ts) ?? { ts: p.ts };
      row[`s${s.sensorId}`] = p.avg;
      byTs.set(p.ts, row);
    }
  }
  return [...byTs.values()].sort((a, b) => a.ts - b.ts);
}

// Dashboard trend (last 6 h of 1-minute values): zoomable like every other chart; zoom only, nothing finer to fetch here.
export default function TrendChart({ series, names, tMin, tMax, hours }) {
  const rows = useMemo(() => toRows(series), [series]);
  const full = useMemo(() => rowsExtent(rows), [rows]);
  const zoom = useChartZoom({ full, resetKey: series.map((s) => s.sensorId).join(',') });
  if (rows.length === 0) return <p className="text-slate-500">ยังไม่มีข้อมูลในช่วง 6 ชั่วโมงล่าสุด</p>;
  const lines = series.map((s, i) => ({ key: `s${s.sensorId}`, name: names[s.sensorId] ?? `เซนเซอร์ ${s.sensorId}`, stroke: COLORS[i % COLORS.length] }));
  const band = tMin != null && tMax != null ? { min: tMin, max: tMax } : null;
  return <ZoomableChart rows={rows} lines={lines} zoom={zoom} band={band} hours={hours} ariaLabel="กราฟแนวโน้มอุณหภูมิ" />;
}
