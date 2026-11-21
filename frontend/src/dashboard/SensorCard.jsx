import StatusBadge from '../components/StatusBadge.jsx';
import SimBadge from '../components/SimBadge.jsx';
import { formatAgo, formatPercent, formatTemp, formatTime } from '../lib/format.js';
import { BatteryLabel } from '../components/SensorHealth.jsx';
import { NEVER_REPORTED } from '../lib/sensorStatusText.js';

export function sensorStatus(s) {
  if (s.neverReported) return 'never';
  if (!s.online) return 'offline';
  if (s.inRange === false) return 'out';
  return 'ok';
}

export const STATUS_BADGE = {
  out: { tone: 'danger', label: 'นอกเกณฑ์' },
  never: { tone: 'never', label: NEVER_REPORTED },
  offline: { tone: 'offline', label: 'ออฟไลน์' },
  ok: { tone: 'ok', label: 'ในเกณฑ์' },
};

export default function SensorCard({ sensor: s }) {
  const status = sensorStatus(s);
  const style = {
    never: 'bg-slate-50 text-slate-500 border-slate-200 border-dashed',
    offline: 'bg-slate-100 text-slate-500 border-slate-300',
    out: 'bg-red-50 border-red-500 border-2 animate-blink',
    ok: 'bg-white border-slate-200',
  }[status];
  const badge = STATUS_BADGE[status];
  return (
    <div data-testid="sensor-card" className={`rounded-xl shadow p-4 border ${style}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-1.5 font-medium"><span className="min-w-0 break-words">{s.name}</span><SimBadge sensor={s} /></h3>
        <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
      </div>
      {status === 'never' ? (
        <p className="text-sm text-slate-500 mt-2">รอข้อมูลชุดแรกจากเซนเซอร์</p>
      ) : (
        <>
          {status === 'offline' && s.temp != null && <p className="text-xs font-medium text-slate-600 mt-1">ค่าล่าสุดก่อนออฟไลน์ (ไม่ใช่ค่าปัจจุบัน)</p>}
          <p className={`text-3xl font-semibold mt-1 ${status === 'out' ? 'text-red-700' : ''} ${status === 'offline' ? 'text-slate-400 line-through decoration-1' : ''}`}>{formatTemp(s.temp ?? null)}</p>
          <p className="text-sm">
            ความชื้น {formatPercent(s.humidity ?? null)} · แบต <BatteryLabel value={s.battery} empty="ไม่มีข้อมูล" />
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {s.ts ? `อ่านล่าสุด ${formatTime(s.ts)} (${formatAgo(s.ts)})` : 'ยังไม่เคยได้รับข้อมูล'}
          </p>
        </>
      )}
    </div>
  );
}
