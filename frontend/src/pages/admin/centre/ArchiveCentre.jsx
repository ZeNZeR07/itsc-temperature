import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from '../../../api.js';
import { errorMessage } from '../../../lib/errors.js';
import { ConfirmDialog } from '../../../components/ConfirmDialog.jsx';
import Notice from '../../../components/Notice.jsx';

export const ARCHIVED_NOTICE = 'ลบศูนย์แล้ว';

// Danger zone of /admin/rooms/:id (admin only): "ลบศูนย์" = archive. The dialog shows what will happen and needs the exact
// centre name before the confirm button works. The centre cannot be restored (nothing is physically deleted, history stays).
export default function ArchiveCentre({ room }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setPreview(null);
    apiFetch(`/api/rooms/${room.id}/archive-preview`).then((d) => live && setPreview(d)).catch(() => live && setError('โหลดข้อมูลที่จะได้รับผลกระทบไม่สำเร็จ'));
    return () => { live = false; };
  }, [open, room.id]);

  const close = () => {
    if (busy) return;
    setOpen(false);
    setTyped('');
    setError(null);
  };
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/rooms/${room.id}/archive`, { method: 'POST', body: {} });
      navigate('/admin/rooms', { state: { notice: ARCHIVED_NOTICE } });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <>
      <p className="text-sm text-slate-600">
        ศูนย์จะถูกซ่อนจากทุกหน้า เซนเซอร์ในศูนย์จะกลับเป็น “ยังไม่ระบุศูนย์” และเหตุการณ์ที่ยังเปิดอยู่จะถูกปิด ลบแล้วกู้คืนไม่ได้ (ประวัติและรายงานเดิมยังดูได้)
      </p>
      <button type="button" onClick={() => setOpen(true)} className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50">
        ลบศูนย์
      </button>
      {open && (
        <ConfirmDialog
          title={`ลบศูนย์ “${room.name}”`}
          confirmLabel="ยืนยันลบศูนย์"
          autoFocusConfirm={false}
          busy={busy || typed !== room.name}
          onConfirm={confirm}
          onCancel={close}
        >
          <div className="text-sm text-slate-700 space-y-2">
            {preview ? (
              <ul className="list-disc pl-5">
                <li>{`เซนเซอร์ ${preview.sensors} ตัว จะกลับเป็น “ยังไม่ระบุศูนย์” (ข้อมูลและค่า Calibration ยังอยู่)`}</li>
                <li>{`แอร์ ${preview.acUnits} ตัว ผัง และเวลาเปิด-ปิด จะเก็บไว้กับศูนย์ที่ลบ`}</li>
                <li>{`เหตุการณ์ที่ยังเปิดอยู่ ${preview.openIncidents} รายการ จะถูกปิด (ไม่ส่งแจ้งเตือน Telegram)`}</li>
              </ul>
            ) : (
              !error && <p className="text-slate-500">กำลังโหลด…</p>
            )}
            <p className="font-medium text-red-700">ลบแล้วกู้คืนไม่ได้ (ประวัติและรายงานเดิมยังดูได้)</p>
            <label className="block">
              <span className="block mb-1">พิมพ์ชื่อศูนย์เพื่อยืนยัน</span>
              <input
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder={room.name}
                autoComplete="off"
                autoFocus
                className="w-full rounded border border-slate-300 px-2 py-1.5"
              />
            </label>
            {error && <Notice tone="error">{error}</Notice>}
          </div>
        </ConfirmDialog>
      )}
    </>
  );
}
