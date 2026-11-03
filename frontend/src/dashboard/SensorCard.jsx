import { formatTemp } from '../lib/format.js';

export default function SensorCard({ sensor: s }) {
  const offline = !s.online;
  const outOfRange = !offline && s.inRange === false;
  const style = offline
    ? 'bg-slate-200 text-slate-500 border-slate-300'
    : outOfRange
      ? 'bg-white border-red-500 border-2 animate-blink'
      : 'bg-white border-slate-200';
  return (
    <div data-testid="sensor-card" className={`rounded-xl shadow p-4 border ${style}`}>
      <div className="flex items-center justify-between">
        <h3 className="font-medium">{s.name}</h3>
        {offline && <span className="text-xs rounded-full bg-slate-400 text-white px-2 py-0.5">ออฟไลน์</span>}
        {outOfRange && <span className="text-xs rounded-full bg-red-600 text-white px-2 py-0.5">นอกเกณฑ์</span>}
      </div>
      <p className="text-2xl font-semibold">{formatTemp(s.temp ?? null)}</p>
      <p className="text-sm">
        ความชื้น {s.humidity != null ? `${s.humidity}%` : 'ไม่มีข้อมูล'} · แบต {s.battery != null ? `${s.battery}%` : 'ไม่มีข้อมูล'}
      </p>
    </div>
  );
}
