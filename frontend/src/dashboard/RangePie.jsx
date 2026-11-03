import { Cell, Legend, Pie, PieChart, ResponsiveContainer } from 'recharts';

export default function RangePie({ pct }) {
  if (pct == null) return <p className="text-slate-500">ไม่มีข้อมูล</p>;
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
      <p className="text-center text-sm text-slate-600">ในเกณฑ์ {pct.toFixed(1)}%</p>
    </div>
  );
}
