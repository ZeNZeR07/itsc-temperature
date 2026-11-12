import { useState } from 'react';
import { apiFetch } from '../../../api.js';
import { errorMessage } from '../../../lib/errors.js';
import { DEFAULT_HOURS, toRows, fromRows, validateRows } from '../../../lib/hours.js';
import Field, { inputClass } from '../../../components/Field.jsx';
import { btnPrimary, btnSecondary } from '../../../components/buttons.js';
import { toast } from '../../../components/Toast.jsx';
import { HoursTable } from './HoursEditor.jsx';
import { useCanEdit } from '../../../auth/useCanEdit.js';

const FIELDS = ['name', 'site', 'width_m', 'depth_m', 'height_m'];
const positive = (v) => v !== '' && Number(v) > 0 && Number(v) <= 1000;

export function validateCentre(f) {
  const e = {};
  if (!f.name.trim()) e.name = 'กรุณากรอกชื่อศูนย์';
  for (const k of ['width_m', 'depth_m', 'height_m']) {
    if (!positive(f[k])) e[k] = 'ใส่ตัวเลขมากกว่า 0 (เมตร)';
  }
  return e;
}

// Name, site and size of a centre. Without `initial` it creates a new centre and also asks for the weekly hours.
export default function CentreForm({ initial, onSaved, onCancel }) {
  const creating = !initial?.id;
  const [f, setF] = useState(() =>
    Object.fromEntries(FIELDS.map((k) => [k, initial?.[k] == null ? (k === 'height_m' && creating ? '3' : '') : String(initial[k])])),
  );
  const [rows, setRows] = useState(() => toRows(DEFAULT_HOURS));
  const [errors, setErrors] = useState({});
  const [hourErrors, setHourErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const canEdit = useCanEdit();
  // the section's save button is the primary one only while this section has unsaved edits (a new centre always has something to save)
  const dirty = creating || FIELDS.some((k) => f[k] !== (initial?.[k] == null ? '' : String(initial[k])));

  async function submit(e) {
    e.preventDefault();
    setError(null);
    const errs = validateCentre(f);
    const hErrs = creating ? validateRows(rows) : {};
    setErrors(errs);
    setHourErrors(hErrs);
    if (Object.keys(errs).length || Object.keys(hErrs).length) return;
    const body = {
      name: f.name.trim(),
      site: f.site.trim() || null,
      width_m: Number(f.width_m),
      depth_m: Number(f.depth_m),
      height_m: Number(f.height_m),
    };
    if (creating) body.hours = fromRows(rows);
    setBusy(true);
    try {
      const out = creating
        ? await apiFetch('/api/rooms', { method: 'POST', body })
        : await apiFetch(`/api/rooms/${initial.id}`, { method: 'PATCH', body });
      toast(creating ? `เพิ่มศูนย์ “${body.name}” แล้ว` : `บันทึกข้อมูลศูนย์ “${body.name}” แล้ว`);
      onSaved(out?.room ?? { ...initial, ...body });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (!creating && !canEdit) {
    return (
      <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm" aria-label="ข้อมูลทั่วไปของศูนย์">
        <div className="col-span-2"><dt className="text-slate-500">ชื่อศูนย์</dt><dd>{initial.name}</dd></div>
        <div className="col-span-2"><dt className="text-slate-500">สถานที่</dt><dd>{initial.site || '-'}</dd></div>
        <div><dt className="text-slate-500">กว้าง (ม.)</dt><dd>{initial.width_m}</dd></div>
        <div><dt className="text-slate-500">ลึก (ม.)</dt><dd>{initial.depth_m}</dd></div>
        <div><dt className="text-slate-500">สูง (ม.)</dt><dd>{initial.height_m}</dd></div>
      </dl>
    );
  }

  return (
    <form noValidate onSubmit={submit} className="space-y-4" aria-label={creating ? 'เพิ่มศูนย์ใหม่' : 'ข้อมูลทั่วไปของศูนย์'}>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 items-start">
        <Field label="ชื่อศูนย์" error={errors.name} className="col-span-2">
          <input value={f.name} onChange={set('name')} maxLength={100} className={inputClass} />
        </Field>
        <Field label="สถานที่" hint="ไม่บังคับ เช่น อาคาร/ชั้น" className="col-span-2">
          <input value={f.site} onChange={set('site')} maxLength={100} className={inputClass} />
        </Field>
        <Field label="กว้าง (ม.)" hint="ซ้าย–ขวาบนผัง (แกน x)" error={errors.width_m}>
          <input type="number" step="0.01" min="0.1" value={f.width_m} onChange={set('width_m')} className={inputClass} />
        </Field>
        <Field label="ลึก (ม.)" hint="บน–ล่างบนผัง (แกน y)" error={errors.depth_m}>
          <input type="number" step="0.01" min="0.1" value={f.depth_m} onChange={set('depth_m')} className={inputClass} />
        </Field>
        <Field label="สูง (ม.)" hint="ใช้กับมุมมอง 3D" error={errors.height_m}>
          <input type="number" step="0.01" min="0.1" value={f.height_m} onChange={set('height_m')} className={inputClass} />
        </Field>
      </div>
      {creating && (
        <fieldset>
          <legend className="text-sm font-medium text-slate-700 mb-1">เวลาเปิด-ปิดแต่ละวัน</legend>
          <HoursTable
            rows={rows}
            onChange={(next) => {
              setRows(next);
              if (Object.keys(hourErrors).length) setHourErrors(validateRows(next));
            }}
            errors={hourErrors}
            idPrefix="new-centre-hours"
          />
        </fieldset>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={dirty ? btnPrimary : btnSecondary}>
          {creating ? 'เพิ่มศูนย์' : 'บันทึกข้อมูลศูนย์'}
        </button>
        {onCancel && <button type="button" onClick={onCancel} className={btnSecondary}>ยกเลิก</button>}
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </form>
  );
}
