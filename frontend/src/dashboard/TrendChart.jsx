import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatTemp, formatTime } from '../lib/format.js';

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

export default function TrendChart({ series, names, tMin, tMax }) {
  const rows = toRows(series);
  if (rows.length === 0) return <p className="text-slate-500">ยังไม่มีข้อมูลในช่วง 6 ชั่วโมงล่าสุด</p>;
  return (
    <div style={{ width: '100%', height: 280 }}>
      <ResponsiveContainer>
        <LineChart data={rows}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="ts" tickFormatter={formatTime} minTickGap={24} />
          <YAxis domain={['auto', 'auto']} unit="°C" width={56} />
          <Tooltip labelFormatter={formatTime} formatter={(v) => formatTemp(v)} />
          <Legend />
          {/* extendDomain keeps the threshold lines visible even when every value is well inside the band. */}
          {tMin != null && (
            <ReferenceLine y={tMin} stroke="#2563eb" strokeDasharray="4 4" ifOverflow="extendDomain" label={{ value: `ต่ำสุด ${tMin}`, position: 'insideBottomLeft', fill: '#2563eb', fontSize: 11 }} />
          )}
          {tMax != null && (
            <ReferenceLine y={tMax} stroke="#dc2626" strokeDasharray="4 4" ifOverflow="extendDomain" label={{ value: `สูงสุด ${tMax}`, position: 'insideTopLeft', fill: '#dc2626', fontSize: 11 }} />
          )}
          {series.map((s, i) => (
            <Line
              key={s.sensorId}
              type="monotone"
              dataKey={`s${s.sensorId}`}
              name={names[s.sensorId] ?? `เซนเซอร์ ${s.sensorId}`}
              stroke={COLORS[i % COLORS.length]}
              dot={false}
              connectNulls
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
