import { formatAgo, formatDateTime, formatTemp } from '../../lib/format.js';
import { batteryInfo, signalInfo } from '../../lib/sensorHealth.js';
import { BatteryLabel, SignalLabel } from '../../components/SensorHealth.jsx';

// The three value cells (ค่าล่าสุด / แบตเตอรี่ / สัญญาณ) of a sensor row, identical on /admin/sensors and the centre page.
// A cell with nothing to show keeps its "-" on the desktop table but is marked `cell-empty`, which the phone card hides
// (index.css) — a never-reported / switched-off / unassigned sensor card then has only name, MAC, centre, status and actions.
// The cells carry `metric`: on a phone the ones that are present share one line.
export default function SensorMetricCells({ sensor, latest }) {
  const off = sensor.state === 'disabled';
  const hasTemp = !off && latest?.temp != null;
  const hasBattery = !off && batteryInfo(latest?.battery) != null;
  const hasSignal = !off && signalInfo(latest?.rssi) != null;
  const cls = (has) => `metric whitespace-nowrap${has ? '' : ' cell-empty'}`;
  return (
    <>
      <td data-label="ค่าล่าสุด" className={cls(hasTemp)}>
        {hasTemp ? <span>{formatTemp(latest.temp)} <span className="text-xs text-slate-500" title={formatDateTime(latest.ts)}>{formatAgo(latest.ts)}</span></span> : '-'}
      </td>
      <td data-label="แบตเตอรี่" className={cls(hasBattery)}>{hasBattery ? <BatteryLabel value={latest.battery} /> : '-'}</td>
      <td data-label="สัญญาณ" className={cls(hasSignal)}>{hasSignal ? <SignalLabel rssi={latest.rssi} /> : '-'}</td>
    </>
  );
}
