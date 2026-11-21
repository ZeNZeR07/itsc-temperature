import { Link } from 'react-router-dom';
import { NO_DATA, formatPercent } from '../lib/format.js';
import { coverageText, enoughCoverage, notEnoughDataText } from '../../../shared/coverage.js';

// "7 วันล่าสุด" summary for one centre. AC units are only ever listed by code + incident count:
// they have no sensor of their own, so no temperature or confidence is shown here.
export default function WeekCard({ week, roomId, error = false }) {
  const href = week && roomId != null ? `/incidents?roomId=${roomId}&from=${week.from}&state=all` : null;
  const opened = week?.incidentsOpened ?? null;
  // too little data (coverage under the setting, default 50%): "ข้อมูลไม่พอ (ครบ 4%)" is the main text, the in-range % only small beside it
  const enough = week ? enoughCoverage(week.coveragePct, week.coverageMinPct) : true;
  return (
    <section data-testid="week-card" className="bg-white rounded-xl shadow p-4">
      <h2 className="font-medium mb-3">7 วันล่าสุด</h2>
      {week == null ? (
        error ? (
          <p role="alert" className="text-red-700">โหลดสรุป 7 วันไม่สำเร็จ</p>
        ) : (
          <p className="text-slate-500">กำลังโหลด...</p>
        )
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <p className="text-sm text-slate-500">เวลาที่อยู่ในเกณฑ์</p>
            {week.closedAllPeriod && week.inRangePct7d == null ? (
              <p className="text-lg font-semibold text-slate-600">ศูนย์ปิดตลอด 7 วันล่าสุด</p>
            ) : week.inRangePct7d == null ? (
              <p className="text-xl font-semibold text-slate-800">{NO_DATA}</p>
            ) : enough ? (
              <p className="text-xl font-semibold text-slate-800">{formatPercent(week.inRangePct7d, 1)}</p>
            ) : (
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-lg font-semibold text-amber-800">{notEnoughDataText(week.coveragePct)}</span>
                <span className="text-xs text-slate-500">{`ในเกณฑ์ ${formatPercent(week.inRangePct7d, 1)}`}</span>
              </p>
            )}
            {/* the coverage appears once: inside "ข้อมูลไม่พอ (ครบ N%)" when too low, as its own line otherwise */}
            {enough && week.inRangePct7d != null && <p className="text-xs text-slate-500 mt-0.5">{coverageText(week.coveragePct)}</p>}
            {enough && week.inRangePct7d != null && week.incomplete && (
              <p role="note" className="text-xs text-amber-800 mt-0.5">ข้อมูลไม่ครบ — ตัวเลขนี้คิดเฉพาะช่วงที่ได้รับข้อมูล</p>
            )}
          </div>
          <div>
            <p className="text-sm text-slate-500">เหตุการณ์ที่เกิดขึ้น</p>
            <p className="text-xl font-semibold text-slate-800">
              {opened > 0 && href ? (
                <Link to={href} className="text-sky-700 underline">{`${opened} ครั้ง`}</Link>
              ) : (
                `${opened ?? 0} ครั้ง`
              )}
            </p>
            {opened > 0 && (
              <p className="text-xs text-slate-500 mt-0.5">
                {week.incidentsStillOpen > 0 ? 'ยังไม่ปิดบางรายการ' : 'ปิดครบแล้ว'}
              </p>
            )}
          </div>
          <div>
            <p className="text-sm text-slate-500">แอร์ที่มีเหตุการณ์มากสุด</p>
            {week.topAc.length === 0 ? (
              <p className="text-xl font-semibold text-slate-800">ยังไม่มีเหตุการณ์ของแอร์</p>
            ) : (
              <ol className="mt-1 space-y-0.5">
                {week.topAc.map((a) => (
                  <li key={a.acId} className="text-sm">
                    <span className="font-medium">{a.name && a.name !== a.code ? `${a.name} (${a.code})` : a.code}</span> — {a.count} ครั้ง
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
