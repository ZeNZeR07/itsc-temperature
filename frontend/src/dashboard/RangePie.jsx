import { Cell, Legend, Pie, PieChart, ResponsiveContainer } from 'recharts';
import { formatPercent } from '../lib/format.js';
import { coverageText, enoughCoverage, notEnoughDataText } from '../../../shared/coverage.js';

// incomplete: some sensors are offline, so the % only covers the time data actually arrived.
// coveragePct (share of the 24 h that has data) below the minimum: no chart — "ข้อมูลไม่พอ (ครบ 8%)" with the in-range % small.
// closed: the centre had no open minute in the 24 h (only opening hours count), so there is nothing to judge.
export default function RangePie({ pct, incomplete = false, coveragePct = null, minPct, closed = false }) {
  if (closed && pct == null) return <p className="text-slate-500">ศูนย์ปิดตลอด 24 ชั่วโมงล่าสุด</p>;
  if (pct == null) return <p className="text-slate-500">ยังไม่มีข้อมูลในเวลาเปิดทำการ (24 ชั่วโมงล่าสุด)</p>;
  if (coveragePct != null && !enoughCoverage(coveragePct, minPct)) {
    return (
      <div data-testid="range-not-enough">
        <p className="text-lg font-semibold text-amber-800">{notEnoughDataText(coveragePct)}</p>
        <p className="text-xs text-slate-500 mt-0.5">{`ในเกณฑ์ ${formatPercent(pct, 1)}`}</p>
      </div>
    );
  }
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
      {coveragePct != null && <p className="text-center text-xs text-slate-500">{coverageText(coveragePct)}</p>}
      {incomplete && (
        <p role="note" className="text-center text-xs text-amber-800 mt-1">ข้อมูลไม่ครบ — มีเซนเซอร์ออฟไลน์ ตัวเลขนี้คิดเฉพาะช่วงที่ได้รับข้อมูล</p>
      )}
    </div>
  );
}
