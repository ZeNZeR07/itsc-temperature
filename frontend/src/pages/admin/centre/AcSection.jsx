import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../../../api.js';
import { errorMessage } from '../../../lib/errors.js';
import StatusBadge from '../../../components/StatusBadge.jsx';
import LoadingState from '../../../components/LoadingState.jsx';
import Field, { inputClass } from '../../../components/Field.jsx';
import { useConfirm } from '../../../components/ConfirmDialog.jsx';
import { toast } from '../../../components/Toast.jsx';
import { useCanEdit } from '../../../auth/useCanEdit.js';
import { acKindLabel, isWallAc } from '../../../floorplan/acKind.js';

const EMPTY = { code: '', name: '', x_m: '', y_m: '' };
const cellInput = 'w-full min-w-[5rem] rounded-md border border-slate-300 px-2 py-1 aria-[invalid=true]:border-red-500';

function validateAc(f) {
  const errs = {};
  if (!f.code.trim()) errs.code = 'กรุณากรอกรหัสแอร์ เช่น AC-5';
  if (f.x_m === '' || Number.isNaN(Number(f.x_m))) errs.x_m = 'กรุณากรอกตำแหน่ง x';
  if (f.y_m === '' || Number.isNaN(Number(f.y_m))) errs.y_m = 'กรุณากรอกตำแหน่ง y';
  return errs;
}

function EditRow({ ac, onSave, onCancel }) {
  const [f, setF] = useState({ code: ac.code, name: ac.name ?? '', x_m: String(ac.x_m), y_m: String(ac.y_m) });
  const [errors, setErrors] = useState({});
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  function save() {
    const errs = validateAc(f);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const body = { code: f.code.trim(), x_m: Number(f.x_m), y_m: Number(f.y_m) };
    if (f.name.trim()) body.name = f.name.trim();
    onSave(body);
  }
  const msg = Object.values(errors)[0];
  return (
    <tr>
      <td data-label="รหัส"><input aria-label={`รหัสแอร์ ${ac.code}`} value={f.code} onChange={set('code')} maxLength={16} aria-invalid={errors.code ? 'true' : undefined} className={cellInput} /></td>
      <td data-label="ชื่อ"><input aria-label={`ชื่อแอร์ ${ac.code}`} value={f.name} onChange={set('name')} maxLength={64} className={cellInput} /></td>
      <td data-label="x (ม.)"><input aria-label={`x ของ ${ac.code}`} type="number" step="0.01" value={f.x_m} onChange={set('x_m')} aria-invalid={errors.x_m ? 'true' : undefined} className={cellInput} /></td>
      <td data-label="y (ม.)"><input aria-label={`y ของ ${ac.code}`} type="number" step="0.01" value={f.y_m} onChange={set('y_m')} aria-invalid={errors.y_m ? 'true' : undefined} className={cellInput} /></td>
      <td data-label="ชนิด">{acKindLabel(ac.kind)}</td>
      <td data-label="สถานะ">{msg && <span className="text-xs font-medium text-red-600">{msg}</span>}</td>
      <td className="text-right whitespace-nowrap space-x-1">
        <button type="button" onClick={save} className="rounded-md bg-sky-600 text-white px-2 py-1 hover:bg-sky-700">บันทึก</button>
        <button type="button" onClick={onCancel} className="rounded-md border border-slate-300 px-2 py-1">ยกเลิก</button>
      </td>
    </tr>
  );
}

// แอร์ของศูนย์: list, add, edit and disable.
export default function AcSection({ room }) {
  const [acs, setAcs] = useState(null);
  const [f, setF] = useState(EMPTY);
  const [editing, setEditing] = useState(null);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [confirm, confirmDialog] = useConfirm();
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const canEdit = useCanEdit();

  const load = useCallback(
    () =>
      apiFetch(`/api/rooms/${room.id}/ac-units`)
        .then((d) => setAcs(d.acUnits ?? []))
        .catch((err) => {
          setAcs([]);
          setError(errorMessage(err));
        }),
    [room.id],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function add(e) {
    e.preventDefault();
    setError(null);
    const errs = validateAc(f);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const body = { code: f.code.trim(), x_m: Number(f.x_m), y_m: Number(f.y_m) };
    if (f.name.trim()) body.name = f.name.trim();
    try {
      await apiFetch(`/api/rooms/${room.id}/ac-units`, { method: 'POST', body });
      toast(`เพิ่มแอร์ ${body.code} แล้ว`);
      setF(EMPTY);
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function update(ac, body, done) {
    setError(null);
    try {
      await apiFetch(`/api/ac-units/${ac.id}`, { method: 'PATCH', body });
      toast(done);
      setEditing(null);
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function disable(ac) {
    const ok = await confirm({
      title: `ปิดใช้แอร์ ${ac.code}?`,
      message: 'แอร์ตัวนี้จะไม่ถูกใช้ในกฎวิเคราะห์แอร์และไม่แสดงบนผัง ข้อมูลเดิมยังอยู่',
      confirmLabel: 'ปิดใช้แอร์',
    });
    if (!ok) return;
    setError(null);
    try {
      await apiFetch(`/api/ac-units/${ac.id}`, { method: 'DELETE' });
      toast(`ปิดใช้แอร์ ${ac.code} แล้ว`);
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="space-y-3">
      {acs === null ? (
        <LoadingState />
      ) : acs.length === 0 ? (
        <p className="text-sm text-slate-500">{canEdit ? 'ยังไม่มีแอร์ในศูนย์นี้ เพิ่มได้จากฟอร์มด้านล่าง' : 'ยังไม่มีแอร์ในศูนย์นี้'}</p>
      ) : (
        <table className="data-table table-stack">
          <thead>
            <tr><th>รหัส</th><th>ชื่อ</th><th>x (ม.)</th><th>y (ม.)</th><th>ชนิด</th><th>สถานะ</th>{canEdit && <th><span className="sr-only">การจัดการ</span></th>}</tr>
          </thead>
          <tbody>
            {acs.map((ac) =>
              editing === ac.id ? (
                <EditRow key={ac.id} ac={ac} onCancel={() => setEditing(null)} onSave={(body) => update(ac, body, `บันทึกแอร์ ${body.code} แล้ว`)} />
              ) : (
                <tr key={ac.id} className={ac.active ? undefined : 'text-slate-500'}>
                  <td data-label="รหัส" className="font-medium">{ac.code}</td>
                  <td data-label="ชื่อ">{ac.name}</td>
                  <td data-label="x (ม.)">{ac.x_m}</td>
                  <td data-label="y (ม.)">{ac.y_m}</td>
                  <td data-label="ชนิด">{acKindLabel(ac.kind)}{isWallAc(ac) && ac.mount_height_m != null ? ` · สูง ${Number(ac.mount_height_m).toFixed(2)} ม.` : ''}</td>
                  <td data-label="สถานะ"><StatusBadge tone={ac.active ? 'ok' : 'neutral'}>{ac.active ? 'ใช้งาน' : 'ปิดใช้'}</StatusBadge></td>
                  {canEdit && <td className="text-right whitespace-nowrap space-x-1">
                    <button type="button" aria-label={`แก้ไข ${ac.code}`} onClick={() => setEditing(ac.id)} className="rounded-md border border-slate-300 px-2 py-1 hover:bg-slate-50">แก้ไข</button>
                    {ac.active ? (
                      <button type="button" aria-label={`ปิดใช้ ${ac.code}`} onClick={() => disable(ac)} className="rounded-md border border-red-300 text-red-700 px-2 py-1 hover:bg-red-50">ปิดใช้</button>
                    ) : (
                      <button type="button" aria-label={`เปิดใช้ ${ac.code}`} onClick={() => update(ac, { active: 1 }, `เปิดใช้แอร์ ${ac.code} แล้ว`)} className="rounded-md border border-slate-300 px-2 py-1 hover:bg-slate-50">เปิดใช้</button>
                    )}
                  </td>}
                </tr>
              ),
            )}
          </tbody>
        </table>
      )}
      {canEdit && <form noValidate onSubmit={add} aria-label="เพิ่มแอร์" className="grid grid-cols-2 sm:grid-cols-[8rem_10rem_8rem_8rem_auto] gap-3 items-start">
        <Field label="รหัสแอร์" error={errors.code}>
          <input value={f.code} onChange={set('code')} maxLength={16} className={inputClass} />
        </Field>
        <Field label="ชื่อ" hint="ไม่บังคับ">
          <input value={f.name} onChange={set('name')} maxLength={64} className={inputClass} />
        </Field>
        <Field label="x (ม.)" hint={`0–${room.width_m} จากซ้าย`} error={errors.x_m}>
          <input type="number" step="0.01" value={f.x_m} onChange={set('x_m')} className={inputClass} />
        </Field>
        <Field label="y (ม.)" hint={`0–${room.depth_m} จากบน`} error={errors.y_m}>
          <input type="number" step="0.01" value={f.y_m} onChange={set('y_m')} className={inputClass} />
        </Field>
        <div className="col-span-2 sm:col-span-1 sm:pt-6">
          <button type="submit" className="rounded-md bg-sky-600 text-white px-4 py-1.5 font-medium hover:bg-sky-700">เพิ่มแอร์</button>
        </div>
      </form>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {canEdit && <p className="text-xs text-slate-500">ลากวางตำแหน่งแอร์บนผังได้ที่หน้า “ผังห้อง” (ปุ่มแก้ไขผัง)</p>}
      {confirmDialog}
    </div>
  );
}
