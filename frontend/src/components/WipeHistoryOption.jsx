import { useEffect, useState } from 'react';
import { apiFetch } from '../api.js';
import { formatDate, formatDateTime, formatTime } from '../lib/format.js';

// What is already stored for a sensor that is about to be (re-)added. `query` is `mac=<12 hex>` or `id=<n>`; null = nothing to
// ask yet. Returns the history-info answer, or null while loading / for a brand-new MAC / when the sensor is already added.
export function useSensorHistory(query) {
  const [state, setState] = useState({ query: null, info: null });
  useEffect(() => {
    if (!query) return undefined;
    let cancelled = false;
    apiFetch(`/api/sensors/history-info?${query}`)
      .then((info) => { if (!cancelled) setState({ query, info }); })
      .catch(() => { if (!cancelled) setState({ query, info: null }); });
    return () => { cancelled = true; };
  }, [query]);
  const info = state.query === query ? state.info : null;
  // hasHistory is the server's verdict: a deleted MAC (or a deleted one heard again) with data; never a first discovery
  return info?.hasHistory ? info : null;
}

const nf = (n) => Number(n).toLocaleString('th-TH');

export function historySummary(info) {
  // the same day is written once: "9/11/2569 14:32 → 15:10"
  const sameDay = info.from != null && info.to != null && formatDate(info.from) === formatDate(info.to);
  const parts = [`${formatDateTime(info.from)} → ${sameDay ? formatTime(info.to) : formatDateTime(info.to)}`];
  parts.push(`ค่าดิบ ${nf(info.rawRows)} แถว`);
  parts.push(`รายนาที ${nf(info.minuteRows)} นาที`);
  if (info.calibrations > 0) parts.push(`สอบเทียบ ${nf(info.calibrations)} รอบ`);
  return parts.join(' · ');
}

// "ล้างประวัติเดิมของเซนเซอร์นี้" (default off). Shown only when the sensor already has history (a rediscovered one, or a MAC that
// existed before); the parent keeps `checked` and sends wipeHistory with the add.
export default function WipeHistoryOption({ info, checked, onChange }) {
  if (!info) return null;
  return (
    <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm">
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span>
          <span className="font-medium">ล้างประวัติเดิมของเซนเซอร์นี้</span>
          <span className="block text-slate-700">มีประวัติเดิม {historySummary(info)}</span>
          <span className="block text-xs text-slate-500">
            ติ๊ก = ลบค่าอุณหภูมิ การรับสัญญาณ และการสอบเทียบเดิมทิ้งก่อนเพิ่ม (เหตุการณ์เก่าไม่ถูกลบ) · ไม่ติ๊ก = ใช้ประวัติเดิมต่อ
          </span>
        </span>
      </label>
    </div>
  );
}
