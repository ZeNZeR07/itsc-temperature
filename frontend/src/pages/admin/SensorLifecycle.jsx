import { useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { sensorTitle } from '../../lib/mac.js';
import { ConfirmDialog, useConfirm } from '../../components/ConfirmDialog.jsx';
import Notice from '../../components/Notice.jsx';
import { toast } from '../../components/Toast.jsx';
import { useCanEdit } from '../../auth/useCanEdit.js';

// What each action does. Shown once (in the confirm dialog / on the detail page), never repeated on every list row.
export const DISABLE_HELP = 'พักเซนเซอร์ที่แบตหมด ส่งซ่อม หรือค่าเพี้ยน — ยังอยู่ที่เดิมบนผัง (สีเทา) ไม่นำค่าไปใช้ ไม่แจ้งเตือน';
export const ENABLE_HELP = 'เปิดกลับมาใช้ที่ตำแหน่งเดิมทันที';
export const IGNORE_HELP = 'ใช้กับเซนเซอร์ที่ไม่ได้ติดในศูนย์ของเรา (เช่น ของห้องข้าง ๆ ที่ gateway รับสัญญาณได้) จะไม่แสดงเป็นเซนเซอร์ใหม่อีก และระบบจะไม่ตรวจกฎแจ้งเตือนของเซนเซอร์นี้ เปิดใช้หรือเพิ่มเข้าศูนย์ภายหลังได้จากหัวข้อ “เซนเซอร์ที่ปิดใช้”';
export const ENABLE_LOOSE_HELP = 'เปิดใช้แล้วเซนเซอร์จะกลับไปอยู่ในรายการ “พบเซนเซอร์ใหม่” ของหน้าศูนย์ — เพิ่มเข้าศูนย์ได้ภายหลัง';
export const DELETE_HELP = 'ใช้เมื่อทิ้งไปแล้ว เปลี่ยนตัวใหม่ หรือใส่ MAC ผิด · ถ้า gateway ยังได้ยินจะกลับมาที่ “พบเซนเซอร์ใหม่” (ของห้องอื่นใช้ “ปิดใช้ชั่วคราว”)';

const rowBtn = 'rounded-md border px-2 py-1 text-sm whitespace-nowrap hover:bg-slate-50 disabled:opacity-50';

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
        <ul className="list-disc pl-5 space-y-1">
          <li>เซนเซอร์จะหายไปจากศูนย์ ผังห้อง และทุกรายการ เหตุการณ์ที่ยังเปิดอยู่จะถูกปิดอัตโนมัติ (ไม่ส่ง Telegram)</li>
          <li>ประวัติและเหตุการณ์เก่ายังเก็บไว้ในรายงาน</li>
        </ul>
        <details className="text-slate-600">
          <summary className="cursor-pointer text-sky-700">รายละเอียด</summary>
          <ul className="mt-1 list-disc pl-5 space-y-1">
            <li>ถ้า gateway ยังได้ยินเซนเซอร์นี้ จะกลับมาที่ “พบเซนเซอร์ใหม่” เหมือนเจอครั้งแรก — ถ้าเป็นของห้องอื่นและไม่อยากเห็นอีก ให้ใช้ “ปิดใช้ชั่วคราว” แทนการลบ</li>
            <li>ข้อมูลเก่าในรายงานจะแสดงชื่อ “(ลบแล้ว)” — ตอนเพิ่มเซนเซอร์นี้กลับมาเลือก “ล้างประวัติเดิม” ได้</li>
          </ul>
        </details>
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

// ปิดใช้ชั่วคราว / เปิดใช้ — keeps the centre + position (grey on the plan), values ignored. Admin only.
// toggle() asks first when switching off (the explanation lives in that dialog); switching back on needs no confirmation.
// onChanged() runs after a successful change. `dialog` must be rendered by the caller.
export function useSensorSwitch(sensor, onChanged) {
  const [confirm, dialog] = useConfirm();
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const disabled = sensor.state === 'disabled';
  const title = sensorTitle(sensor);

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

  async function toggle() {
    if (disabled) return patch(sensor.room_id != null ? 'active' : 'unassigned', `เปิดใช้ “${title}” แล้ว`);
    // a MAC the gateway merely heard (no centre yet) is usually a neighbour's sensor
    const heard = sensor.room_id == null && sensor.state === 'unassigned';
    const ok = await confirm({
      title: `ปิดใช้ชั่วคราว “${title}”?`,
      message: heard
        ? IGNORE_HELP
        : `${DISABLE_HELP} เหตุการณ์ที่ยังเปิดอยู่ของเซนเซอร์นี้จะถูกปิดอัตโนมัติ เปิดใช้กลับมาได้ทันทีที่ตำแหน่งเดิม`,
      confirmLabel: 'ปิดใช้ชั่วคราว',
      tone: 'primary',
    });
    if (ok) return patch('disabled', heard ? `ปิดใช้ “${title}” ชั่วคราวแล้ว — อยู่ที่หัวข้อ “เซนเซอร์ที่ปิดใช้”` : `ปิดใช้ “${title}” ชั่วคราวแล้ว`);
  }

  return { disabled, busy, error, toggle, dialog, title, label: disabled ? 'เปิดใช้' : 'ปิดใช้ชั่วคราว' };
}

// The one small button per list row. No explanation text here (see useSensorSwitch).
export function SensorSwitchButton({ sensor, onChanged }) {
  const canEdit = useCanEdit();
  const sw = useSensorSwitch(sensor, onChanged);
  if (!canEdit) return null;
  return (
    <>
      <button type="button" aria-label={`${sw.label} ${sw.title}`} disabled={sw.busy} onClick={sw.toggle}
        className={`${rowBtn} ${sw.disabled ? 'border-sky-600 text-sky-700' : 'border-slate-300 text-slate-800'}`}>{sw.label}</button>
      {sw.error && <span role="alert" className="block text-xs text-red-600">{sw.error}</span>}
      {sw.dialog}
    </>
  );
}

// Sensor detail page only: switch + a clearly separated danger zone for deleting.
//   ปิดใช้ชั่วคราว / เปิดใช้ — explained here once
//   ลบเซนเซอร์ — removes it from the centre, plan and every list (type the name to confirm)
// onChanged() runs after a successful switch; onDeleted() (defaults to onChanged) after a delete.
export function SensorSwitchSection({ sensor, onChanged }) {
  const canEdit = useCanEdit();
  const sw = useSensorSwitch(sensor, onChanged);
  if (!canEdit) return null;
  // a sensor in no centre is not on any plan: do not promise "stays on the plan"
  const noCentre = sensor.room_id == null;
  const help = sw.disabled ? (noCentre ? ENABLE_LOOSE_HELP : ENABLE_HELP) : (noCentre ? IGNORE_HELP : DISABLE_HELP);
  return (
    <section aria-label="เปิด/ปิดใช้เซนเซอร์" className="bg-white rounded-xl shadow p-4 space-y-2">
      <h2 className="font-medium">{sw.disabled ? 'เซนเซอร์นี้ปิดใช้ชั่วคราวอยู่' : 'ปิดใช้ชั่วคราว'}</h2>
      <p className="text-sm text-slate-600">{help}</p>
      {sw.error && <Notice tone="error">{sw.error}</Notice>}
      <button type="button" aria-label={`${sw.label} ${sw.title}`} disabled={sw.busy} onClick={sw.toggle}
        className={`${rowBtn} ${sw.disabled ? 'border-sky-600 text-sky-700' : 'border-slate-300 text-slate-800'}`}>{sw.label}</button>
      {sw.dialog}
    </section>
  );
}

export function SensorDangerZone({ sensor, onChanged, onDeleted }) {
  const canEdit = useCanEdit();
  const [deleting, setDeleting] = useState(false);
  if (!canEdit) return null;
  return (
    <section aria-labelledby="sensor-danger-title" className="rounded-xl border border-red-200 bg-red-50/40 p-4 space-y-2">
      <h2 id="sensor-danger-title" className="font-medium text-red-800">ลบเซนเซอร์</h2>
      <p className="text-sm text-slate-700">{DELETE_HELP}</p>
      <button type="button" aria-label={`ลบเซนเซอร์ ${sensor.name}`} onClick={() => setDeleting(true)}
        className={`${rowBtn} border-red-300 text-red-700 hover:bg-red-50`}>ลบเซนเซอร์</button>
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
    </section>
  );
}
