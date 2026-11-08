import { Link } from 'react-router-dom';
import RowMenu from '../../components/RowMenu.jsx';
import { useSensorSwitch } from './SensorLifecycle.jsx';

export const isPlaced = (s) => s.x_m != null && s.y_m != null;
// Same wording everywhere: วางบนผัง while it has no position, ย้ายบนผัง once it has one.
export const placeLabel = (s) => (isPlaced(s) ? 'ย้ายบนผัง' : 'วางบนผัง');
export const placeHref = (s) => `/floorplan?roomId=${s.room_id}&placeSensor=${s.id}`;

const linkBtn = 'rounded-md border border-slate-300 px-2 py-1 text-sm hover:bg-slate-50 whitespace-nowrap';

// The actions of one sensor row, identical on /admin/sensors and the centre page: admin gets the single everyday button
// (วางบนผัง / ย้ายบนผัง, only for a sensor that belongs to a centre) + "⋯" with the rest. No delete here (detail page only).
// onMoveOut: extra "ย้ายออกจากศูนย์" entry (centre page only).
export default function SensorRowActions({ sensor, canEdit, onMoveOut, onChanged }) {
  const sw = useSensorSwitch(sensor, onChanged);
  const base = `/admin/sensors/${sensor.id}`;
  const label = placeLabel(sensor);
  return (
    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
      {canEdit && sensor.room_id != null && (
        <Link to={placeHref(sensor)} aria-label={`${label} ${sensor.name}`} className={linkBtn}>{label}</Link>
      )}
      <RowMenu
        label={`เมนูเพิ่มเติม ${sensor.name}`}
        items={[
          { label: canEdit ? 'สอบเทียบ' : 'ประวัติสอบเทียบ', to: `${base}?tab=calibration` },
          { label: 'ข้อมูลดิบ', to: `${base}?tab=raw` },
          canEdit && { label: sw.label, onClick: sw.toggle, disabled: sw.busy },
          canEdit && onMoveOut && { label: 'ย้ายออกจากศูนย์', onClick: onMoveOut, danger: true },
        ]}
      />
      {sw.error && <span role="alert" className="basis-full text-xs text-red-600">{sw.error}</span>}
      {sw.dialog}
    </div>
  );
}
