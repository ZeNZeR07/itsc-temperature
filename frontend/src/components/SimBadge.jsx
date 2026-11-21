import { isSimulated } from '../lib/mac.js';

// Small grey "จำลอง" label next to the name of a simulated sensor (MAC 02:51:4d…). Real sensors get nothing.
export default function SimBadge({ sensor, className = '' }) {
  if (!isSimulated(sensor)) return null;
  return (
    <span
      data-testid="sim-badge"
      title="เซนเซอร์จำลอง — ไม่ใช่อุปกรณ์จริง"
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded bg-slate-200 px-1.5 py-0.5 text-xs font-medium text-slate-600 ${className}`}
    >
      จำลอง
    </span>
  );
}
