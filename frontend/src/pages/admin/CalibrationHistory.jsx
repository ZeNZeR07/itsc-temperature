import { useState } from 'react';
import { formatDateTime } from '../../lib/format.js';
import { formatOffset, formatPointsSpan, formatSwing } from '../../lib/calibration.js';
import StatusBadge from '../../components/StatusBadge.jsx';

const SESSION_LABEL = { open: 'ยังไม่เสร็จ', applied: 'นำไปใช้แล้ว', discarded: 'ยกเลิก' };
const TONE = { applied: 'ok', open: 'warning', discarded: 'neutral' };

// One cell: a real <td> on wide screens, a "label: value" line inside a card on phones (the label comes from data-label).
const cell = 'flex items-baseline justify-between gap-3 py-0.5 before:shrink-0 before:text-xs before:text-slate-500 before:content-[attr(data-label)] sm:table-cell sm:py-1.5 sm:pr-4 sm:before:content-none sm:last:pr-0';
const value = 'text-right sm:text-left';

// Calibration history of one sensor: when · who · points / time spent · offset · swing · result.
// Cancelled rounds are hidden behind a link (they are noise next to the applied ones).
export default function CalibrationHistory({ sessions }) {
  const [showCancelled, setShowCancelled] = useState(false);
  const cancelled = sessions.filter((s) => s.status === 'discarded');
  const visible = sessions.filter((s) => showCancelled || s.status !== 'discarded');
  return (
    <>
      {visible.length === 0 ? (
        <p className="text-sm text-slate-500">{sessions.length === 0 ? 'ยังไม่เคยสอบเทียบ' : 'ยังไม่มีรอบที่นำไปใช้ (มีเฉพาะรอบที่ยกเลิก)'}</p>
      ) : (
        <table data-testid="calibration-history" className="block w-full text-sm sm:table">
          <thead className="hidden sm:table-header-group">
            <tr className="text-left text-slate-500 [&_th]:pr-4 [&_th]:pb-1 [&_th]:font-normal [&_th:last-child]:pr-0 [&_th]:whitespace-nowrap">
              <th>เริ่มเมื่อ</th><th>ผู้ทำ</th><th>จุด / ช่วงเวลา</th><th>offset</th><th>ค่าแกว่ง</th><th>ผล</th>
            </tr>
          </thead>
          <tbody className="block space-y-2 sm:table-row-group sm:space-y-0">
            {visible.map((s) => (
              <tr key={s.id} className="block rounded-lg border border-slate-200 px-3 py-2 align-top sm:table-row sm:rounded-none sm:border-0 sm:border-t sm:p-0">
                <td data-label="เริ่มเมื่อ" className={`${cell} sm:whitespace-nowrap`}><span className={value}>{formatDateTime(s.started_at)}</span></td>
                <td data-label="ผู้ทำ" className={cell}><span className={value}>{s.started_by_username ?? '-'}</span></td>
                <td data-label="จุด / ช่วงเวลา" className={`${cell} sm:whitespace-nowrap`}><span className={value}>{formatPointsSpan(s.point_count ?? 0, s.span_ms ?? 0)}</span></td>
                <td data-label="offset" className={`${cell} sm:whitespace-nowrap ${s.result_offset == null ? 'max-sm:hidden' : ''}`}><span className={value}>{s.result_offset != null ? formatOffset(s.result_offset) : '-'}</span></td>
                <td data-label="ค่าแกว่ง" className={`${cell} sm:whitespace-nowrap ${s.error_swing == null ? 'max-sm:hidden' : ''}`}><span className={value}>{formatSwing(s.error_swing)}</span></td>
                <td data-label="ผล" className={cell}>
                  <span className={`${value} flex flex-col items-end sm:items-start`}>
                    <StatusBadge tone={TONE[s.status] ?? 'neutral'}>{SESSION_LABEL[s.status] ?? s.status}</StatusBadge>
                    {s.status === 'applied' && s.reset_at != null && (
                      <span className="mt-0.5 text-xs text-slate-500">{`ถูกคืนค่าแล้ว ${formatDateTime(s.reset_at)}${s.reset_by_username ? ` โดย ${s.reset_by_username}` : ''}`}</span>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {cancelled.length > 0 && (
        <button type="button" className="mt-2 text-sm text-sky-700 underline" aria-expanded={showCancelled} onClick={() => setShowCancelled((v) => !v)}>
          {showCancelled ? 'ซ่อนรอบที่ยกเลิก' : `แสดงรอบที่ยกเลิก (${cancelled.length})`}
        </button>
      )}
    </>
  );
}
