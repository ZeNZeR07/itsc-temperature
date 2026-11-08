import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiFetch } from '../../../api.js';
import { errorMessage } from '../../../lib/errors.js';
import { formatDateTime } from '../../../lib/format.js';
import Notice from '../../../components/Notice.jsx';

export const RESTORED_NOTICE = 'กู้คืนศูนย์แล้ว — ผูกเซนเซอร์ใหม่ที่หน้าเซนเซอร์';

// Body of /admin/rooms/:id for a deleted (archived) centre: read-only, with a way to its history and (admin only) restore.
export default function ArchivedCentre({ room, canRestore }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const restore = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/rooms/${room.id}/restore`, { method: 'POST', body: {} });
      navigate('/admin/rooms', { state: { notice: RESTORED_NOTICE } });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <Notice tone="warning">
        {`ศูนย์นี้ถูกลบแล้ว (ลบเมื่อ ${formatDateTime(room.archived_at)}) ข้อมูลย้อนหลังยังดูได้ — ${canRestore ? 'กู้คืนศูนย์ได้ด้วยปุ่มด้านล่าง' : 'ติดต่อผู้ดูแลระบบถ้าต้องการกู้คืน'}`}
      </Notice>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-3">
        <Link to={`/incidents?roomId=${room.id}`} className="text-sm text-sky-700 hover:underline">เหตุการณ์ของศูนย์นี้</Link>
        {canRestore && (
          <button
            type="button"
            disabled={busy}
            onClick={restore}
            className="rounded-md border border-sky-600 px-3 py-1.5 text-sm font-medium text-sky-700 hover:bg-sky-50 disabled:opacity-50"
          >
            กู้คืนศูนย์นี้
          </button>
        )}
      </div>
    </div>
  );
}
