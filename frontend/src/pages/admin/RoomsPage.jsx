import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { apiFetch } from '../../api.js';
import { summarizeHours } from '../../lib/hours.js';
import { formatDateTime } from '../../lib/format.js';
import { errorMessage } from '../../lib/errors.js';
import PageHeader from '../../components/PageHeader.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import Notice from '../../components/Notice.jsx';
import CentreForm from './centre/CentreForm.jsx';
import { useCanEdit } from '../../auth/useCanEdit.js';

// /admin/rooms - ตั้งค่าศูนย์: list of centres; each opens its own settings page (/admin/rooms/:id).
export default function RoomsPage() {
  const navigate = useNavigate();
  const [rooms, setRooms] = useState(null);
  const [sensors, setSensors] = useState([]);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState(null);
  const [archived, setArchived] = useState([]);
  const [showArchived, setShowArchived] = useState(false);
  const [notice, setNotice] = useState(useLocation().state?.notice ?? null);
  const [restoring, setRestoring] = useState(null);
  const canEdit = useCanEdit();

  const load = useCallback(async () => {
    try {
      // the deleted-centres list is admin only (the server answers 403 to everyone else)
      const [r, s, a] = await Promise.all([
        apiFetch('/api/rooms'),
        apiFetch('/api/sensors'),
        canEdit ? apiFetch('/api/rooms?archived=1') : null,
      ]);
      setRooms(r.rooms ?? []);
      setSensors(s.sensors ?? []);
      setArchived(a?.rooms ?? []);
      setError(null);
    } catch {
      setError('โหลดรายการศูนย์ไม่สำเร็จ');
    }
  }, [canEdit]);
  useEffect(() => {
    load();
  }, [load]);

  const restore = async (room) => {
    setRestoring(room.id);
    setNotice(null);
    try {
      await apiFetch(`/api/rooms/${room.id}/restore`, { method: 'POST', body: {} });
      setNotice('กู้คืนศูนย์แล้ว — ผูกเซนเซอร์ใหม่ที่หน้าเซนเซอร์');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRestoring(null);
    }
  };

  const unassigned = sensors.filter((s) => s.state === 'unassigned' && s.room_id == null).length;
  const count = (roomId, state) => sensors.filter((s) => s.room_id === roomId && (!state || s.state === state)).length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="ตั้งค่าศูนย์"
        description={canEdit ? 'เลือกศูนย์เพื่อตั้งค่าข้อมูลศูนย์ เวลาเปิด-ปิด แอร์ และเซนเซอร์ของศูนย์นั้น' : 'เลือกศูนย์เพื่อดูข้อมูลศูนย์ เวลาเปิด-ปิด แอร์ และเซนเซอร์ (ดูได้อย่างเดียว)'}
        actions={canEdit ? (
          <button type="button" onClick={() => setAdding((a) => !a)} className="rounded-md border border-sky-600 text-sky-700 px-3 py-1.5 text-sm font-medium hover:bg-sky-50">
            {adding ? 'ปิดฟอร์ม' : 'เพิ่มศูนย์ใหม่'}
          </button>
        ) : null}
      />
      {error && <Notice tone="error" onRetry={load}>{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}
      {canEdit && unassigned > 0 && (
        <Notice tone="warning">
          {`มีเซนเซอร์ใหม่ ${unassigned} ตัวที่ยังไม่ผูกกับศูนย์ใด — เปิดศูนย์ที่ติดเซนเซอร์ แล้วกด “เพิ่มเข้าศูนย์นี้” ในหัวข้อ “เซนเซอร์ใหม่ที่ยังไม่ผูก”`}
        </Notice>
      )}
      {canEdit && adding && (
        <section className="bg-white rounded-xl shadow p-4">
          <h2 className="font-medium mb-3">เพิ่มศูนย์ใหม่</h2>
          <CentreForm
            onSaved={(r) => {
              setAdding(false);
              if (r?.id) navigate(`/admin/rooms/${r.id}`);
              else load();
            }}
            onCancel={() => setAdding(false)}
          />
        </section>
      )}
      {rooms === null ? (
        !error && <LoadingState />
      ) : rooms.length === 0 ? (
        <EmptyState title="ยังไม่มีศูนย์">กด “เพิ่มศูนย์ใหม่” เพื่อเริ่มต้น</EmptyState>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-3" aria-label="รายการศูนย์">
          {rooms.map((r) => (
            <li key={r.id} className="bg-white rounded-xl shadow p-4 flex flex-col gap-2">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="font-medium text-slate-900">{r.name}</h2>
                  <p className="text-sm text-slate-500">{`${r.site ? `${r.site} · ` : ''}${r.width_m} × ${r.depth_m} × ${r.height_m} ม.`}</p>
                </div>
                <Link to={`/admin/rooms/${r.id}`} aria-label={`ตั้งค่า ${r.name}`} className="rounded-md bg-sky-600 text-white px-3 py-1.5 text-sm font-medium hover:bg-sky-700">
                  {canEdit ? 'ตั้งค่า' : 'ดู'}
                </Link>
              </div>
              <p className="text-sm"><span className="text-slate-500">เวลาเปิด-ปิด: </span>{summarizeHours(r.hours)}</p>
              <p className="text-sm">
                <span className="text-slate-500">เซนเซอร์: </span>
                {`ใช้งาน ${count(r.id, 'active')} ตัว`}
                {count(r.id, 'disabled') > 0 && ` · ปิดใช้งาน ${count(r.id, 'disabled')} ตัว`}
              </p>
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <section className="bg-white rounded-xl shadow p-4 space-y-3">
          <button
            type="button"
            aria-expanded={showArchived}
            aria-controls="archived-centres"
            onClick={() => setShowArchived((v) => !v)}
            className="flex w-full items-center justify-between text-left font-medium text-slate-800"
          >
            <span>{`ศูนย์ที่ลบแล้ว (${archived.length})`}</span>
            <span aria-hidden="true">{showArchived ? '▲' : '▼'}</span>
          </button>
          {showArchived && (
            <div id="archived-centres">
              {archived.length === 0 ? (
                <p className="text-sm text-slate-500">ยังไม่มีศูนย์ที่ลบ</p>
              ) : (
                <ul className="divide-y divide-slate-100" aria-label="ศูนย์ที่ลบแล้ว">
                  {archived.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-slate-900">{r.name}</p>
                        <p className="text-sm text-slate-500">{`ลบเมื่อ ${formatDateTime(r.archived_at)} · ${r.width_m} × ${r.depth_m} × ${r.height_m} ม.`}</p>
                      </div>
                      <Link to={`/admin/rooms/${r.id}`} className="text-sm text-sky-700 hover:underline">ดูข้อมูล</Link>
                      <button
                        type="button"
                        aria-label={`กู้คืน ${r.name}`}
                        disabled={restoring === r.id}
                        onClick={() => restore(r)}
                        className="rounded-md border border-sky-600 px-3 py-1.5 text-sm font-medium text-sky-700 hover:bg-sky-50 disabled:opacity-50"
                      >
                        กู้คืน
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
