import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';

const DAYS = [
  [1, 'จ.'], [2, 'อ.'], [3, 'พ.'], [4, 'พฤ.'], [5, 'ศ.'], [6, 'ส.'], [7, 'อา.'],
];
const EMPTY_ROOM = { name: '', width_m: '', depth_m: '', height_m: '3', open_time: '08:00', close_time: '20:00', open_days: '1,2,3,4,5' };

function RoomForm({ initial, onSaved, onCancel }) {
  const [f, setF] = useState({ ...EMPTY_ROOM, ...initial });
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
      onSaved(out.room);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-2 md:grid-cols-4 gap-2 items-end">
      <label className="text-sm col-span-2">ชื่อห้อง
        <input value={f.name} onChange={set('name')} required maxLength={100} className="block w-full rounded border px-2 py-1" />
      </label>
      <label className="text-sm">กว้าง (ม.)
        <input type="number" step="0.01" min="0.1" value={f.width_m} onChange={set('width_m')} required className="block w-full rounded border px-2 py-1" />
      </label>
      <label className="text-sm">ลึก (ม.)
        <input type="number" step="0.01" min="0.1" value={f.depth_m} onChange={set('depth_m')} required className="block w-full rounded border px-2 py-1" />
      </label>
      <label className="text-sm">สูง (ม.)
        <input type="number" step="0.01" min="0.1" value={f.height_m} onChange={set('height_m')} required className="block w-full rounded border px-2 py-1" />
      </label>
      <label className="text-sm">เวลาเปิด
        <input type="time" value={f.open_time} onChange={set('open_time')} required className="block w-full rounded border px-2 py-1" />
      </label>
      <label className="text-sm">เวลาปิด
        <input type="time" value={f.close_time} onChange={set('close_time')} required className="block w-full rounded border px-2 py-1" />
      </label>
      <fieldset className="col-span-2 flex flex-wrap gap-2 text-sm">
        <legend className="sr-only">วันเปิด</legend>
        {DAYS.map(([d, l]) => (
          <label key={d} className="flex items-center gap-1">
            <input type="checkbox" checked={days.has(d)} onChange={() => toggleDay(d)} />{l}
          </label>
        ))}
      </fieldset>
      <div className="col-span-2 flex gap-2">
        <button type="submit" className="rounded bg-sky-600 text-white px-3 py-1">{initial?.id ? 'บันทึกห้อง' : 'เพิ่มห้อง'}</button>
        {onCancel && <button type="button" onClick={onCancel} className="rounded border px-3 py-1">ยกเลิก</button>}
      </div>
      {error && <p role="alert" className="col-span-full text-sm text-red-600">{error}</p>}
    </form>
  );
}

function AcSection({ room }) {
  const [acs, setAcs] = useState([]);
  const [f, setF] = useState({ code: '', name: '', x_m: '', y_m: '' });
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

  const load = useCallback(
    () => apiFetch(`/api/rooms/${room.id}/ac-units`).then((d) => setAcs(d.acUnits ?? [])).catch(() => {}),
    [room.id],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function add(e) {
    e.preventDefault();
    setError(null);
    const body = { code: f.code.trim(), x_m: Number(f.x_m), y_m: Number(f.y_m) };
    if (f.name.trim()) body.name = f.name.trim();
    try {
      await apiFetch(`/api/rooms/${room.id}/ac-units`, { method: 'POST', body });
      setF({ code: '', name: '', x_m: '', y_m: '' });
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function disable(ac) {
    setError(null);
    try {
      await apiFetch(`/api/ac-units/${ac.id}`, { method: 'DELETE' });
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function enable(ac) {
    setError(null);
    try {
      await apiFetch(`/api/ac-units/${ac.id}`, { method: 'PATCH', body: { active: 1 } });
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="mt-3">
      <h3 className="font-medium">แอร์ในห้อง</h3>
      <table className="w-full text-sm my-2">
        <thead>
          <tr className="text-left text-slate-500"><th>รหัส</th><th>ชื่อ</th><th>x (ม.)</th><th>y (ม.)</th><th>สถานะ</th><th /></tr>
        </thead>
        <tbody>
          {acs.map((ac) => (
            <tr key={ac.id} className="border-t">
              <td className="py-1">{ac.code}</td>
              <td>{ac.name}</td>
              <td>{ac.x_m}</td>
              <td>{ac.y_m}</td>
              <td>{ac.active ? 'ใช้งาน' : 'ปิดใช้'}</td>
              <td>
                {ac.active ? (
                  <button type="button" aria-label={`ปิดใช้ ${ac.code}`} onClick={() => disable(ac)} className="rounded border px-2 py-0.5">ปิดใช้</button>
                ) : (
                  <button type="button" aria-label={`เปิดใช้ ${ac.code}`} onClick={() => enable(ac)} className="rounded border px-2 py-0.5">เปิดใช้</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form onSubmit={add} className="flex flex-wrap items-end gap-2">
        <label className="text-sm">รหัสแอร์
          <input value={f.code} onChange={set('code')} required maxLength={16} className="block w-24 rounded border px-2 py-1" />
        </label>
        <label className="text-sm">ชื่อ
          <input value={f.name} onChange={set('name')} maxLength={64} className="block w-32 rounded border px-2 py-1" />
        </label>
        <label className="text-sm">x (ม.)
          <input type="number" step="0.01" value={f.x_m} onChange={set('x_m')} required className="block w-24 rounded border px-2 py-1" />
        </label>
        <label className="text-sm">y (ม.)
          <input type="number" step="0.01" value={f.y_m} onChange={set('y_m')} required className="block w-24 rounded border px-2 py-1" />
        </label>
        <button type="submit" className="rounded bg-sky-600 text-white px-3 py-1">เพิ่มแอร์</button>
      </form>
      {error && <p role="alert" className="text-sm text-red-600 mt-1">{error}</p>}
      <p className="text-xs text-slate-500 mt-1">วางตำแหน่งบนผังได้ที่หน้า “ผังห้อง” (ปุ่มแก้ไขผัง)</p>
    </div>
  );
}

export default function RoomsPage() {
  const [rooms, setRooms] = useState([]);
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);

  const load = useCallback(
    () =>
      apiFetch('/api/rooms')
        .then((d) => {
          const list = d.rooms ?? [];
          setRooms(list);
          setSelected((cur) => cur ?? list[0]?.id ?? null);
        })
        .catch(() => {}),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);

  const room = rooms.find((r) => r.id === selected);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h1 className="text-lg font-semibold">จัดการห้องและแอร์</h1>
        <button type="button" onClick={() => setAdding((a) => !a)} className="rounded border px-3 py-1 text-sm">
          {adding ? 'ปิดฟอร์ม' : 'เพิ่มห้องใหม่'}
        </button>
      </div>
      {adding && (
        <section className="bg-white rounded-xl shadow p-4">
          <RoomForm
            onSaved={(r) => {
              setAdding(false);
              setSelected(r.id);
              load();
            }}
            onCancel={() => setAdding(false)}
          />
        </section>
      )}
      <div className="flex gap-2 flex-wrap">
        {rooms.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => {
              setSelected(r.id);
              setEditing(false);
            }}
            className={`rounded px-3 py-1 border ${r.id === selected ? 'bg-sky-600 text-white' : 'bg-white'}`}
          >
            {r.name}
          </button>
        ))}
      </div>
      {room && (
        <section className="bg-white rounded-xl shadow p-4">
          <div className="flex items-center gap-3">
            <h2 className="font-medium">{room.name}</h2>
            <span className="text-sm text-slate-500">
              {room.width_m} × {room.depth_m} × {room.height_m} ม. · เปิด {room.open_time}–{room.close_time}
            </span>
            <a href={`/floorplan?roomId=${room.id}`} className="rounded border px-2 py-0.5 text-sm ml-auto">แก้ไขผัง</a>
            <button type="button" onClick={() => setEditing((e) => !e)} className="rounded border px-2 py-0.5 text-sm">
              {editing ? 'ปิดฟอร์ม' : 'แก้ไขห้อง'}
            </button>
          </div>
          {editing && (
            <div className="mt-2">
              <RoomForm
                initial={room}
                onSaved={() => {
                  setEditing(false);
                  load();
                }}
                onCancel={() => setEditing(false)}
              />
            </div>
          )}
          <AcSection room={room} />
        </section>
      )}
    </div>
  );
}
