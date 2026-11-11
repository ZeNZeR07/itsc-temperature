import { Link } from 'react-router-dom';
import { formatDateTime } from '../../../lib/format.js';
import Notice from '../../../components/Notice.jsx';

// Body of /admin/rooms/:id for a deleted (archived) centre: read-only, with a way to its history. A deleted centre cannot be restored.
export default function ArchivedCentre({ room }) {
  return (
    <div className="space-y-3">
      <Notice tone="warning">
        {`ศูนย์นี้ถูกลบแล้ว (ลบเมื่อ ${formatDateTime(room.archived_at)}) ข้อมูลย้อนหลังยังดูได้`}
      </Notice>
      <Link to={`/incidents?roomId=${room.id}&state=all`} className="block w-fit text-sm text-sky-700 hover:underline">เหตุการณ์ของศูนย์นี้</Link>
    </div>
  );
}
