import { Cell, Legend, Pie, PieChart, ResponsiveContainer } from 'recharts';
import { formatPercent } from '../lib/format.js';

// incomplete: some sensors are offline, so the % only covers the time data actually arrived.
export default function RangePie({ pct, incomplete = false }) {
  if (pct == null) return <p className="text-slate-500">ยังไม่มีข้อมูลใน 24 ชั่วโมงล่าสุด</p>;
  const data = [
    { name: 'ในเกณฑ์', value: pct },
    { name: 'นอกเกณฑ์', value: Math.max(0, 100 - pct) },
  ];
  return (
    <div style={{ width: '100%', height: 220 }}>
      <ResponsiveContainer>
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" innerRadius={45} outerRadius={75}>
            <Cell fill="#16a34a" />
            <Cell fill="#dc2626" />
          </Pie>
          <Legend />
        </PieChart>
      </ResponsiveContainer>
      <p className="text-center text-sm text-slate-600">ในเกณฑ์ {formatPercent(pct, 1)}</p>
      {incomplete && (
        <p role="note" className="text-center text-xs text-amber-800 mt-1">ข้อมูลไม่ครบ — มีเซนเซอร์ออฟไลน์ ตัวเลขนี้คิดเฉพาะช่วงที่ได้รับข้อมูล</p>
      )}
    </div>
  );
}
