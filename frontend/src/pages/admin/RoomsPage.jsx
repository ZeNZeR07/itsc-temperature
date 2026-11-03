import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import PageHeader from '../../components/PageHeader.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import Notice from '../../components/Notice.jsx';
import Field, { inputClass } from '../../components/Field.jsx';
import { useConfirm } from '../../components/ConfirmDialog.jsx';
import { toast } from '../../components/Toast.jsx';

const DAYS = [
  [1, 'จ.'], [2, 'อ.'], [3, 'พ.'], [4, 'พฤ.'], [5, 'ศ.'], [6, 'ส.'], [7, 'อา.'],
];
const DAY_NAME = Object.fromEntries(DAYS);
const EMPTY_ROOM = { name: '', width_m: '', depth_m: '', height_m: '3', open_time: '08:00', close_time: '20:00', open_days: '1,2,3,4,5' };

const positive = (v) => v !== '' && Number(v) > 0 && Number(v) <= 1000;

function validateRoom(f) {
  const e = {};
  if (!f.name.trim()) e.name = 'กรุณากรอกชื่อห้อง';
  for (const k of ['width_m', 'depth_m', 'height_m']) {
    if (!positive(f[k])) e[k] = 'ใส่ตัวเลขมากกว่า 0 (เมตร)';
  }
  if (!f.open_time) e.open_time = 'กรุณาเลือกเวลาเปิด';
  if (!f.close_time) e.close_time = 'กรุณาเลือกเวลาปิด';
  else if (f.open_time && f.close_time <= f.open_time) e.close_time = 'เวลาปิดต้องหลังเวลาเปิด';
  if (!f.open_days) e.open_days = 'เลือกวันเปิดทำการอย่างน้อย 1 วัน';
  return e;
}

function RoomForm({ initial, onSaved, onCancel }) {
  const [f, setF] = useState(() => {
    const merged = { ...EMPTY_ROOM, ...initial };
    return Object.fromEntries(Object.keys(EMPTY_ROOM).map((k) => [k, merged[k] == null ? '' : String(merged[k])]));
  });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const days = new Set(f.open_days.split(',').filter(Boolean).map(Number));

  function toggleDay(d) {
    const next = new Set(days);
    if (next.has(d)) next.delete(d);
    else next.add(d);
    setF((p) => ({ ...p, open_days: [...next].sort().join(',') }));
  }

  async function submit(e) {
    e.preventDefault();
    setError(null);
    const errs = validateRoom(f);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const body = {
      name: f.name.trim(),
      width_m: Number(f.width_m),
      depth_m: Number(f.depth_m),
      height_m: Number(f.height_m),
      open_time: f.open_time,
      close_time: f.close_time,
      open_days: f.open_days,
    };
    try {
      const out = initial?.id
        ? await apiFetch(`/api/rooms/${initial.id}`, { method: 'PATCH', body })
        : await apiFetch('/api/rooms', { method: 'POST', body });
      toast(initial?.id ? `บันทึกห้อง “${body.name}” แล้ว` : `เพิ่มห้อง “${body.name}” แล้ว`);
      onSaved(out?.room ?? { ...initial, ...body });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <form noValidate onSubmit={submit} className="grid grid-cols-2 md:grid-cols-4 gap-3 items-start">
      <Field label="ชื่อห้อง" error={errors.name} className="col-span-2">
        <input value={f.name} onChange={set('name')} maxLength={100} className={inputClass} />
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
      <Field label="เวลาเปิด" error={errors.open_time}>
        <input type="time" value={f.open_time} onChange={set('open_time')} className={inputClass} />
      </Field>
      <Field label="เวลาปิด" error={errors.close_time}>
        <input type="time" value={f.close_time} onChange={set('close_time')} className={inputClass} />
      </Field>
      <fieldset className="col-span-2 text-sm" aria-describedby={errors.open_days ? 'open-days-err' : undefined}>
        <legend className="font-medium text-slate-700 mb-1">วันเปิดทำการ</legend>
        <div className="flex flex-wrap gap-3">
          {DAYS.map(([d, l]) => (
            <label key={d} className="flex items-center gap-1">
              <input type="checkbox" checked={days.has(d)} onChange={() => toggleDay(d)} />{l}
            </label>
          ))}
        </div>
        {errors.open_days && <p id="open-days-err" className="mt-1 text-xs font-medium text-red-600">{errors.open_days}</p>}
        <p className="mt-1 text-xs text-slate-500">กฎ “ห้องเย็นช้าหลังเปิดแอร์” ใช้เวลาเปิดและวันเปิดนี้</p>
      </fieldset>
      <div className="col-span-2 md:col-span-4 flex gap-2">
        <button type="submit" className="rounded-md bg-sky-600 text-white px-4 py-1.5 font-medium hover:bg-sky-700">{initial?.id ? 'บันทึกห้อง' : 'เพิ่มห้อง'}</button>
        {onCancel && <button type="button" onClick={onCancel} className="rounded-md border border-slate-300 px-4 py-1.5">ยกเลิก</button>}
      </div>
      {error && <p role="alert" className="col-span-full text-sm text-red-600">{error}</p>}
    </form>
  );
}

function AcSection({ room }) {
  const [acs, setAcs] = useState(null);
  const [f, setF] = useState({ code: '', name: '', x_m: '', y_m: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [confirm, confirmDialog] = useConfirm();
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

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
    const errs = {};
    if (!f.code.trim()) errs.code = 'กรุณากรอกรหัสแอร์ เช่น AC-5';
    if (f.x_m === '' || Number.isNaN(Number(f.x_m))) errs.x_m = 'กรุณากรอกตำแหน่ง x';
    if (f.y_m === '' || Number.isNaN(Number(f.y_m))) errs.y_m = 'กรุณากรอกตำแหน่ง y';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const body = { code: f.code.trim(), x_m: Number(f.x_m), y_m: Number(f.y_m) };
    if (f.name.trim()) body.name = f.name.trim();
    try {
      await apiFetch(`/api/rooms/${room.id}/ac-units`, { method: 'POST', body });
      toast(`เพิ่มแอร์ ${body.code} แล้ว`);
      setF({ code: '', name: '', x_m: '', y_m: '' });
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function disable(ac) {
    const ok = await confirm({
      title: `ปิดใช้แอร์ ${ac.code}?`,
      message: 'แอร์ตัวนี้จะไม่ถูกใช้ในกฎวิเคราะห์แอร์และไม่แสดงบนผัง ข้อมูลเดิมยังอยู่ และเปิดใช้กลับได้',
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

  async function enable(ac) {
    setError(null);
    try {
      await apiFetch(`/api/ac-units/${ac.id}`, { method: 'PATCH', body: { active: 1 } });
      toast(`เปิดใช้แอร์ ${ac.code} แล้ว`);
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="mt-4 space-y-3">
      <h3 className="font-medium">แอร์ในห้อง</h3>
      {acs === null ? (
        <LoadingState />
      ) : acs.length === 0 ? (
        <p className="text-sm text-slate-500">ยังไม่มีแอร์ในห้องนี้ เพิ่มได้จากฟอร์มด้านล่าง</p>
      ) : (
        <table className="data-table table-stack">
          <thead>
            <tr><th>รหัส</th><th>ชื่อ</th><th>x (ม.)</th><th>y (ม.)</th><th>สถานะ</th><th><span className="sr-only">การจัดการ</span></th></tr>
          </thead>
          <tbody>
            {acs.map((ac) => (
              <tr key={ac.id} className={ac.active ? undefined : 'text-slate-500'}>
                <td data-label="รหัส" className="font-medium">{ac.code}</td>
                <td data-label="ชื่อ">{ac.name}</td>
                <td data-label="x (ม.)">{ac.x_m}</td>
                <td data-label="y (ม.)">{ac.y_m}</td>
                <td data-label="สถานะ"><StatusBadge tone={ac.active ? 'ok' : 'neutral'}>{ac.active ? 'ใช้งาน' : 'ปิดใช้'}</StatusBadge></td>
                <td className="text-right">
                  {ac.active ? (
                    <button type="button" aria-label={`ปิดใช้ ${ac.code}`} onClick={() => disable(ac)} className="rounded-md border border-red-300 text-red-700 px-2 py-1 hover:bg-red-50">ปิดใช้</button>
                  ) : (
                    <button type="button" aria-label={`เปิดใช้ ${ac.code}`} onClick={() => enable(ac)} className="rounded-md border border-slate-300 px-2 py-1 hover:bg-slate-50">เปิดใช้</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form noValidate onSubmit={add} className="grid grid-cols-2 sm:grid-cols-[8rem_10rem_8rem_8rem_auto] gap-3 items-start">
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
      </form>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <p className="text-xs text-slate-500">ลากวางตำแหน่งบนผังได้ที่หน้า “ผังห้อง” (ปุ่มแก้ไขผัง)</p>
      {confirmDialog}
    </div>
  );
}

export default function RoomsPage() {
  const [rooms, setRooms] = useState(null);
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(
    () =>
      apiFetch('/api/rooms')
        .then((d) => {
          const list = d.rooms ?? [];
          setRooms(list);
          setError(null);
          setSelected((cur) => cur ?? list[0]?.id ?? null);
        })
        .catch(() => setError('โหลดรายการห้องไม่สำเร็จ')),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);

  const room = rooms?.find((r) => r.id === selected);
  const days = (room?.open_days ?? '').split(',').filter(Boolean).map((d) => DAY_NAME[Number(d)]).join(' ');

  return (
    <div className="space-y-4">
      <PageHeader
        title="จัดการห้องและแอร์"
        description="ขนาดห้อง เวลาเปิด-ปิด และตำแหน่งแอร์ในแต่ละห้อง"
        actions={
          <button type="button" onClick={() => setAdding((a) => !a)} className="rounded-md border border-sky-600 text-sky-700 px-3 py-1.5 text-sm font-medium hover:bg-sky-50">
            {adding ? 'ปิดฟอร์ม' : 'เพิ่มห้องใหม่'}
          </button>
        }
      />
      {error && <Notice tone="error" onRetry={load}>{error}</Notice>}
      {adding && (
        <section className="bg-white rounded-xl shadow p-4">
          <h2 className="font-medium mb-3">เพิ่มห้องใหม่</h2>
          <RoomForm
            onSaved={(r) => {
              setAdding(false);
              if (r?.id) setSelected(r.id);
              load();
            }}
            onCancel={() => setAdding(false)}
          />
        </section>
      )}
      {rooms === null ? (
        !error && <LoadingState />
      ) : rooms.length === 0 ? (
        <EmptyState title="ยังไม่มีห้อง">กด “เพิ่มห้องใหม่” เพื่อเริ่มต้น</EmptyState>
      ) : (
        <div role="tablist" aria-label="เลือกห้อง" className="flex gap-2 flex-wrap">
          {rooms.map((r) => (
            <button
              key={r.id}
              type="button"
              role="tab"
              aria-selected={r.id === selected}
              onClick={() => {
                setSelected(r.id);
                setEditing(false);
              }}
              className={`rounded-md px-3 py-1.5 border ${r.id === selected ? 'bg-sky-600 border-sky-600 text-white' : 'bg-white border-slate-300 hover:bg-slate-50'}`}
            >
              {r.name}
            </button>
          ))}
        </div>
      )}
      {room && (
        <section className="bg-white rounded-xl shadow p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="font-medium">{room.name}</h2>
              <p className="text-sm text-slate-500">
                {room.width_m} × {room.depth_m} × {room.height_m} ม. · เปิด {room.open_time}–{room.close_time} น. · {days}
              </p>
            </div>
            <Link to={`/floorplan?roomId=${room.id}`} className="rounded-md border border-slate-300 px-3 py-1 text-sm hover:bg-slate-50">แก้ไขผัง</Link>
            <button type="button" onClick={() => setEditing((e) => !e)} className="rounded-md border border-slate-300 px-3 py-1 text-sm hover:bg-slate-50">
              {editing ? 'ปิดฟอร์ม' : 'แก้ไขห้อง'}
            </button>
          </div>
          {editing && (
            <div className="mt-3 border-t border-slate-100 pt-3">
              <RoomForm
                key={room.id}
                initial={room}
                onSaved={() => {
                  setEditing(false);
                  load();
                }}
                onCancel={() => setEditing(false)}
              />
            </div>
          )}
          <AcSection key={room.id} room={room} />
        </section>
      )}
    </div>
  );
}
