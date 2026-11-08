import { signalInfo, batteryInfo } from '../lib/sensorHealth.js';

const TONE_TEXT = { ok: 'text-green-700', warning: 'text-amber-700', danger: 'text-red-700' };

// "ดี (-65 dBm)" coloured by level; '-' when the sensor reported no RSSI. The dot keeps it readable without colour.
export function SignalLabel({ rssi, empty = '-' }) {
  const s = signalInfo(rssi);
  if (!s) return <span className="text-slate-500">{empty}</span>;
  return (
    <span data-level={s.level} className={`whitespace-nowrap font-medium ${TONE_TEXT[s.tone]}`}>
      <span aria-hidden="true">● </span>{s.text}
    </span>
  );
}

// "85%"; below the low-battery threshold "12% แบตต่ำ" in the warning colour.
export function BatteryLabel({ value, empty = '-' }) {
  const b = batteryInfo(value);
  if (!b) return <span className="text-slate-500">{empty}</span>;
  if (!b.low) return <span className="whitespace-nowrap">{b.text}</span>;
  return (
    <span data-low="true" className="whitespace-nowrap font-medium text-amber-800">
      {b.text} <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-xs ring-1 ring-inset ring-amber-200">{b.warning}</span>
    </span>
  );
}
