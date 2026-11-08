import { useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { ConfirmDialog, useConfirm } from '../../components/ConfirmDialog.jsx';
import Notice from '../../components/Notice.jsx';
import { toast } from '../../components/Toast.jsx';
import { useCanEdit } from '../../auth/useCanEdit.js';

// One-line explanations shown under the buttons so the two actions are never confused.
export const DISABLE_HELP = 'พักเซนเซอร์ที่แบตหมด ส่งซ่อม หรือค่าเพี้ยน — ยังอยู่ที่เดิมบนผัง (สีเทา) ไม่นำค่าไปใช้ ไม่แจ้งเตือน';
export const ENABLE_HELP = 'เปิดกลับมาใช้ที่ตำแหน่งเดิมทันที';
export const DELETE_HELP = 'ใช้เมื่อทิ้งไปแล้ว เปลี่ยนตัวใหม่ หรือใส่ MAC ผิด — เอาออกจากศูนย์ ผัง และทุกรายการ';

const actionBtn = 'rounded-md border px-2 py-1 text-sm whitespace-nowrap hover:bg-slate-50';

function DeleteDialog({ sensor, onClose, onDone }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const r = await apiFetch(`/api/sensors/${sensor.id}`, { method: 'DELETE' });
      toast(`ลบเซนเซอร์ “${sensor.name}” แล้ว`);
      onDone(r);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      title={`ลบเซนเซอร์ “${sensor.name}”`}
      confirmLabel="ยืนยันลบเซนเซอร์"
      autoFocusConfirm={false}
      busy={busy || typed !== sensor.name}
      onConfirm={confirm}
      onCancel={() => !busy && onClose()}
    >
      <div className="text-sm text-slate-700 space-y-2">
        <ul className="list-disc pl-5">
          <li>เซนเซอร์จะถูกเอาออกจากศูนย์ ผังห้อง และทุกรายการ ค่าที่ส่งมาจะไม่ถูกนำมาใช้อีก</li>
          <li>เหตุการณ์ที่ยังเปิดอยู่ของเซนเซอร์นี้จะถูกปิดอัตโนมัติ (ไม่ส่ง Telegram)</li>
          <li>ถ้ามีข้อมูลหรือเหตุการณ์เก่า ระบบจะเก็บไว้ในรายงานโดยแสดงชื่อ “(ลบแล้ว)” — เพิ่ม MAC เดิมกลับเข้ามาใหม่ได้</li>
        </ul>
        <label className="block">
          <span className="block mb-1">พิมพ์ชื่อเซนเซอร์เพื่อยืนยัน</span>
          <input
            type="text"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={sensor.name}
            autoComplete="off"
            autoFocus
            className="w-full rounded border border-slate-300 px-2 py-1.5"
          />
        </label>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </ConfirmDialog>
  );
}

// The two ways to take a sensor out of service, side by side with a one-line explanation under each (admin only):
//   ปิดใช้งานชั่วคราว / เปิดใช้งาน — keeps centre + position (grey on the plan), values ignored
//   ลบเซนเซอร์ — removes it from the centre, plan and every list (type the name to confirm)
// only="delete": just the delete button (a MAC the gateway merely heard has nothing to switch off).
// onChanged() runs after a successful disable / enable; onDeleted() (defaults to onChanged) after a delete.
export default function SensorLifecycle({ sensor, onChanged, onDeleted, only = null }) {
  const canEdit = useCanEdit();
  const [confirm, confirmDialog] = useConfirm();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!canEdit) return null;

  const disabled = sensor.state === 'disabled';

  async function patch(state, done) {
    setError(null);
    setBusy(true);
    try {
      await apiFetch(`/api/sensors/${sensor.id}`, { method: 'PATCH', body: { state } });
      toast(done);
      await onChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    const ok = await confirm({
      title: `ปิดใช้งานชั่วคราว “${sensor.name}”?`,
      message: 'เซนเซอร์จะอยู่ที่เดิมบนผังและแสดงเป็นสีเทา “ปิดใช้” ระบบจะไม่นำค่าไปใช้และไม่แจ้งเตือน เหตุการณ์ที่ยังเปิดอยู่ของเซนเซอร์นี้จะถูกปิดอัตโนมัติ เปิดใช้งานกลับมาได้ทันทีที่ตำแหน่งเดิม',
      confirmLabel: 'ปิดใช้งานชั่วคราว',
      tone: 'primary',
    });
    if (ok) patch('disabled', `ปิดใช้งาน “${sensor.name}” ชั่วคราวแล้ว`);
  }

  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-2 text-left">
      {error && <div className="basis-full"><Notice tone="error">{error}</Notice></div>}
      {only !== 'delete' && (
        <div className="max-w-[15rem] space-y-0.5">
          {disabled ? (
            <button type="button" aria-label={`เปิดใช้งาน ${sensor.name}`} disabled={busy} onClick={() => patch(sensor.room_id != null ? 'active' : 'unassigned', `เปิดใช้งาน “${sensor.name}” แล้ว`)}
              className={`${actionBtn} border-sky-600 text-sky-700`}>เปิดใช้งาน</button>
          ) : (
            <button type="button" aria-label={`ปิดใช้งานชั่วคราว ${sensor.name}`} disabled={busy} onClick={disable}
              className={`${actionBtn} border-slate-300 text-slate-800`}>ปิดใช้งานชั่วคราว</button>
          )}
          <p className="text-xs text-slate-500">{disabled ? ENABLE_HELP : DISABLE_HELP}</p>
        </div>
      )}
      <div className="max-w-[15rem] space-y-0.5">
        <button type="button" aria-label={`ลบเซนเซอร์ ${sensor.name}`} onClick={() => setDeleting(true)}
          className={`${actionBtn} border-red-300 text-red-700 hover:bg-red-50`}>ลบเซนเซอร์</button>
        <p className="text-xs text-slate-500">{DELETE_HELP}</p>
      </div>
      {confirmDialog}
      {deleting && (
        <DeleteDialog
          sensor={sensor}
          onClose={() => setDeleting(false)}
          onDone={async () => {
            setDeleting(false);
            await (onDeleted ?? onChanged)?.();
          }}
        />
      )}
    </div>
  );
}
