import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { targetName } from '../lib/incidents.js';
import { gatewayPath } from '../lib/gateways.js';

// The target of an incident as a link, like the sensor name on every other page:
// sensor → its detail page (staff/admin only: /admin is closed to viewers), AC → the floor plan of its centre,
// gateway → its own page for an admin, the gateway list for staff. Deleted or unknown targets stay plain text.
export default function TargetLink({ incident }) {
  const { user } = useAuth();
  const name = targetName(incident);
  const t = incident.target;
  const cls = 'font-medium text-sky-700 hover:underline';
  if (!t?.name || t.name.endsWith('(ลบแล้ว)')) return <span>{name}</span>;
  const staff = user?.role === 'admin' || user?.role === 'staff';
  if (incident.target_kind === 'sensor' && staff && incident.target_id != null) {
    return <Link className={cls} to={`/admin/sensors/${incident.target_id}`}>{name}</Link>;
  }
  if ((incident.target_kind === 'ac' || incident.target_kind === 'ac_zone') && t.roomId != null) {
    return <Link className={cls} to={`/floorplan?roomId=${t.roomId}`}>{name}</Link>;
  }
  if (incident.target_kind === 'gateway' && staff) {
    return <Link className={cls} to={gatewayPath(incident.target_id, user?.role === 'admin')}>{name}</Link>;
  }
  return <span>{name}</span>;
}
