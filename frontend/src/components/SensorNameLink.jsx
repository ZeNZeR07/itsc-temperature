import { Link } from 'react-router-dom';
import { formatMac, hasAutoName } from '../lib/mac.js';
import SimBadge from './SimBadge.jsx';

// The sensor name as a link to its detail page. A sensor in no centre that only has the gateway's label ("MI_C") is shown by
// its MAC with that label in grey, the same on every page.
export default function SensorNameLink({ sensor, truncate = false, forceMac = false }) {
  const mac = forceMac || (sensor.room_id == null && hasAutoName(sensor));
  const text = mac ? formatMac(sensor.mac) : sensor.name;
  const label = mac ? (sensor.name && sensor.name.toLowerCase() !== `mi_${sensor.mac}` ? sensor.name : null) : null;
  const cls = [
    'font-medium text-sky-700 hover:underline',
    mac ? 'font-mono text-sm' : '',
    // phone: the name may take two lines (it shares the row with the จำลอง and status badges) instead of being cut to "ชื่อ…"
    truncate ? 'block max-w-[13rem] truncate max-sm:max-w-none max-sm:line-clamp-2 max-sm:whitespace-normal max-sm:break-words' : '',
  ].join(' ');
  return (
    <div className="flex min-w-0 flex-col">
      <span className="flex min-w-0 items-center gap-1.5">
        <Link to={`/admin/sensors/${sensor.id}`} title={text} aria-label={mac ? `รายละเอียด ${text}` : undefined} className={cls}>{text}</Link>
        <SimBadge sensor={sensor} />
      </span>
      {label && <span className="block max-w-[13rem] truncate text-xs text-slate-500 max-sm:max-w-none" title={label}>{label}</span>}
    </div>
  );
}
