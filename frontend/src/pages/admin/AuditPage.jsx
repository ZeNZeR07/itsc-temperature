import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatDateTime } from '../../lib/format.js';
import PageHeader from '../../components/PageHeader.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import Notice from '../../components/Notice.jsx';
import { useCanEdit } from '../../auth/useCanEdit.js';

const PAGE = 100;

// Audit action codes written by the backend (grep "action:" / log(req, ...) in backend/src).
const ACTION_LABEL = {
  'auth.login_success': 'เข้าสู่ระบบ',
  'auth.login_failed': 'เข้าสู่ระบบไม่สำเร็จ',
  'cli.create_admin': 'สร้างบัญชี admin (คำสั่งบนเซิร์ฟเวอร์)',
  'users.create': 'เพิ่มผู้ใช้',
  'users.update': 'แก้ไขผู้ใช้',
  'devices.sensor.update': 'แก้ไขเซนเซอร์',
  'devices.room.create': 'เพิ่มศูนย์',
  'devices.room.update': 'แก้ไขข้อมูลศูนย์',
  'devices.room.hours': 'แก้ไขเวลาเปิด-ปิดศูนย์',
  'devices.ac.create': 'เพิ่มแอร์',
  'devices.ac.update': 'แก้ไขแอร์',
  'devices.ac.delete': 'ปิดใช้แอร์',
  'rules.update': 'แก้ไขกฎแจ้งเตือน',
  'notifier.settings_update': 'ตั้งค่า Telegram',
  'notifier.test': 'ส่งข้อความทดสอบ Telegram',
  'calibration.start': 'เริ่มสอบเทียบเซนเซอร์',
  'calibration.point': 'บันทึกจุดสอบเทียบ',
  'calibration.apply': 'นำค่า offset ไปใช้',
  'calibration.discard': 'ยกเลิกการสอบเทียบ',
  'reports.export': 'ส่งออกรายงาน',
  'incidents.request_technician': 'แจ้งช่าง',
  'incidents.resolve': 'ปิดเหตุการณ์ (ซ่อมแล้ว)',
  'incidents.notes': 'เพิ่มหมายเหตุเหตุการณ์',
};

export function actionLabel(action) {
  if (ACTION_LABEL[action]) return ACTION_LABEL[action];
  if (/^floorplan\..+\.upload$/.test(action)) return 'อัปโหลดไฟล์ผังห้อง';
  if (/^floorplan\..+\.delete$/.test(action)) return 'ลบไฟล์ผังห้อง';
  return null;
}

function formatDetail(detail) {
  if (!detail || typeof detail !== 'object') return detail ? String(detail) : '';
  return Object.entries(detail)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v !== null && typeof v === 'object' ? JSON.stringify(v) : v}`)
    .join(' · ');
}

export default function AuditPage() {
  const isAdmin = useCanEdit(); // staff read the log but may not list users (names fall back to #id)
  const [rows, setRows] = useState(null);
  const [users, setUsers] = useState({});
  const [more, setMore] = useState(true);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (before) => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ limit: String(PAGE) });
      if (before !== undefined) q.set('before', String(before));
      const d = await apiFetch(`/api/audit?${q}`);
      const got = d.entries ?? [];
      setRows((prev) => (before === undefined ? got : [...(prev ?? []), ...got]));
      setMore(got.length === PAGE);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    // Names for the user column; the page still works (showing #id) if this fails.
    if (!isAdmin) return;
    apiFetch('/api/users')
      .then((d) => setUsers(Object.fromEntries((d?.users ?? []).map((u) => [u.id, u]))))
      .catch(() => {});
  }, [load, isAdmin]);

  const userName = (id) => {
    if (id == null) return 'ระบบ';
    const u = users[id];
    return u ? `${u.displayName} (${u.username})` : `#${id}`;
  };

  return (
    <div className="space-y-4">
      <PageHeader title="บันทึกการใช้งาน" description="ใครทำอะไรในระบบ เมื่อไร (audit log) เรียงจากล่าสุด" />
      {error && <Notice tone="error" onRetry={() => load()}>{error}</Notice>}
      <section className="bg-white rounded-xl shadow p-4">
        {rows === null ? (
          !error && <LoadingState />
        ) : rows.length === 0 ? (
          <EmptyState title="ยังไม่มีบันทึก" />
        ) : (
          <table className="data-table table-stack">
            <thead>
              <tr><th>เวลา</th><th>ผู้ใช้</th><th>การกระทำ</th><th>รายละเอียด</th><th>IP</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const label = actionLabel(r.action);
                return (
                  <tr key={r.id} className={`align-top ${r.action === 'auth.login_failed' ? 'bg-amber-50/60' : ''}`}>
                    <td data-label="เวลา" className="whitespace-nowrap">{formatDateTime(r.at)}</td>
                    <td data-label="ผู้ใช้">{userName(r.user_id)}</td>
                    <td data-label="การกระทำ">
                      <div className="text-right sm:text-left">
                        {label && <span className="block">{label}</span>}
                        <code className={label ? 'text-xs text-slate-500' : ''}>{r.action}</code>
                      </div>
                    </td>
                    <td data-label="รายละเอียด" className="break-all text-slate-600">{formatDetail(r.detail)}</td>
                    <td data-label="IP" className="text-slate-500">{r.ip ?? '-'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {rows !== null && more && (
          <button type="button" disabled={loading} onClick={() => load(rows.at(-1)?.id)} className="mt-3 rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50 disabled:opacity-50">
            โหลดเพิ่ม
          </button>
        )}
      </section>
    </div>
  );
}
