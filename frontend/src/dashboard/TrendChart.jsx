import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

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

const hhmm = (ms) =>
  new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);

export default function TrendChart({ series, names, tMin, tMax }) {
  const rows = toRows(series);
  if (rows.length === 0) return <p className="text-slate-500">ไม่มีข้อมูล</p>;
  return (
    <div style={{ width: '100%', height: 260 }}>
      <ResponsiveContainer>
        <LineChart data={rows}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="ts" tickFormatter={hhmm} />
          <YAxis domain={['auto', 'auto']} unit="°C" />
          <Tooltip labelFormatter={hhmm} />
          {tMin != null && <ReferenceLine y={tMin} stroke="#2563eb" strokeDasharray="4 4" />}
          {tMax != null && <ReferenceLine y={tMax} stroke="#dc2626" strokeDasharray="4 4" />}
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
