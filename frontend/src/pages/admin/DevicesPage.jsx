import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatAgo, formatDateTime, formatTemp } from '../../lib/format.js';
import PageHeader from '../../components/PageHeader.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import Notice from '../../components/Notice.jsx';
import Field, { inputClass } from '../../components/Field.jsx';
import { useConfirm } from '../../components/ConfirmDialog.jsx';
import { toast } from '../../components/Toast.jsx';

const STATE_LABEL = { unassigned: 'ยังไม่ผูก', active: 'ใช้งาน', disabled: 'ปิดใช้งาน' };
const NEEDS_ROOM = 'ต้องเลือกห้องก่อนเปิดใช้งานเซนเซอร์';

function BindForm({ sensor, rooms, onDone, onCancel }) {
  const [name, setName] = useState(sensor.name ?? '');
  const [roomId, setRoomId] = useState('');
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);

  async function save(e) {
    e.preventDefault();
    const errs = {};
    if (!name.trim()) errs.name = 'กรุณาตั้งชื่อเซนเซอร์ เช่น “โต๊ะกลาง” หรือ “ใกล้ประตู”';
    if (!roomId) errs.room = NEEDS_ROOM;
    setErrors(errs);
    if (Object.keys(errs).length) return;
    try {
      await apiFetch(`/api/sensors/${sensor.id}`, {
        method: 'PATCH',
        body: { name: name.trim(), roomId: Number(roomId), state: 'active' },
      });
      toast(`ผูก “${name.trim()}” กับห้องแล้ว เซนเซอร์เริ่มแสดงบนภาพรวม`);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <form noValidate onSubmit={save} className="mt-3 grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-start">
      <Field label="ชื่อเซนเซอร์" hint="ตั้งตามตำแหน่งที่ติด เพื่อให้หาเจอง่าย" error={errors.name}>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={64} className={inputClass} />
      </Field>
      <Field label="ห้อง" error={errors.room}>
        <select value={roomId} onChange={(e) => setRoomId(e.target.value)} className={inputClass}>
          <option value="">-- เลือกห้อง --</option>
          {rooms.map((r) => (
            <option key={r.id} value={r.id}>{r.name}</option>
          ))}
        </select>
      </Field>
      <div className="flex gap-2 sm:pt-6">
        <button type="submit" className="rounded-md bg-sky-600 text-white px-3 py-1.5 font-medium hover:bg-sky-700">บันทึก</button>
        <button type="button" onClick={onCancel} className="rounded-md border border-slate-300 px-3 py-1.5">ยกเลิก</button>
      </div>
      {error && <p role="alert" className="text-sm text-red-600 sm:col-span-3">{error}</p>}
    </form>
  );
}

export default function DevicesPage() {
  const [sensors, setSensors] = useState(null);
  const [gateways, setGateways] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [latest, setLatest] = useState({});
  const [binding, setBinding] = useState(null);
  const [error, setError] = useState(null);
  const [confirm, confirmDialog] = useConfirm();

  const load = useCallback(async () => {
    try {
      const [s, g, r, l] = await Promise.all([
        apiFetch('/api/sensors'),
        apiFetch('/api/gateways'),
        apiFetch('/api/rooms'),
        apiFetch('/api/readings/latest'),
      ]);
      setSensors(s.sensors ?? []);
      setGateways(g.gateways ?? []);
      setRooms(r.rooms ?? []);
      setLatest(Object.fromEntries((l.sensors ?? []).map((x) => [x.sensorId, x])));
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function patch(id, body, done) {
    setError(null);
    try {
      await apiFetch(`/api/sensors/${id}`, { method: 'PATCH', body });
      toast(done);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function changeState(s, state) {
    if (state === 'disabled') {
      const ok = await confirm({
        title: `ปิดใช้งาน “${s.name}”?`,
        message: 'เซนเซอร์จะหายจากหน้าภาพรวมและผังห้อง และระบบจะไม่ตรวจกฎแจ้งเตือนของเซนเซอร์นี้ เปิดใช้งานกลับได้ภายหลัง',
        confirmLabel: 'ปิดใช้งาน',
      });
      if (!ok) return;
    }
    patch(s.id, { state }, `เปลี่ยนสถานะ “${s.name}” เป็น ${STATE_LABEL[state]} แล้ว`);
  }

  const roomName = (id) => rooms.find((r) => r.id === id)?.name ?? '-';
  const unassigned = (sensors ?? []).filter((s) => s.state === 'unassigned');

  return (
    <div className="space-y-4">
      <PageHeader title="จัดการอุปกรณ์" description="ผูกเซนเซอร์ใหม่กับห้อง ตั้งชื่อ เปิด/ปิดใช้งาน และดูสถานะ gateway" />
      {error && <Notice tone="error" onRetry={load}>{error}</Notice>}

      {sensors === null ? (
        !error && <LoadingState />
      ) : (
        <>
          <section className={`rounded-xl shadow p-4 ${unassigned.length ? 'bg-amber-50 border border-amber-200' : 'bg-white'}`}>
            <h2 className="font-medium mb-1">เซนเซอร์ใหม่ที่ยังไม่ผูก</h2>
            {unassigned.length === 0 ? (
              <p className="text-sm text-slate-500">ไม่มีเซนเซอร์ใหม่ — เมื่อเปิดเซนเซอร์ตัวใหม่ใกล้ gateway ระบบจะแสดง MAC ที่นี่</p>
            ) : (
              <p className="text-sm text-amber-900 mb-2">ตั้งชื่อและเลือกห้อง เซนเซอร์จึงจะแสดงบนหน้าภาพรวม</p>
            )}
            <ul className="space-y-2">
              {unassigned.map((s) => (
                <li key={s.id} className="rounded-lg border border-slate-200 bg-white p-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <code>{s.mac}</code>
                    <span>{formatTemp(latest[s.id]?.temp ?? null)}</span>
                    {binding !== s.id && (
                      <button type="button" onClick={() => setBinding(s.id)} className="rounded-md border border-sky-600 text-sky-700 px-2 py-1 text-sm hover:bg-sky-50">
                        ตั้งชื่อและผูกห้อง
                      </button>
                    )}
                  </div>
                  {binding === s.id && (
                    <BindForm
                      sensor={s}
                      rooms={rooms}
                      onCancel={() => setBinding(null)}
                      onDone={() => {
                        setBinding(null);
                        load();
                      }}
                    />
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className="bg-white rounded-xl shadow p-4">
            <h2 className="font-medium">เซนเซอร์ทั้งหมด</h2>
            <p className="text-xs text-slate-500 mb-2">แก้ชื่อในช่องแล้วกด Enter (หรือคลิกที่อื่น) เพื่อบันทึก</p>
            {sensors.length === 0 ? (
              <EmptyState title="ยังไม่มีเซนเซอร์">เซนเซอร์จะปรากฏเมื่อ gateway ส่งข้อมูลเข้ามา</EmptyState>
            ) : (
              <table className="data-table table-stack">
                <thead>
                  <tr>
                    <th>ชื่อ</th><th>MAC</th><th>ห้อง</th><th>ค่าล่าสุด</th><th>เห็นล่าสุด</th><th>สถานะ</th>
                  </tr>
                </thead>
                <tbody>
                  {sensors.map((s) => {
                    const l = latest[s.id];
                    return (
                      <tr key={s.id}>
                        <td data-label="ชื่อ">
                          <input
                            aria-label={`ชื่อ ${s.mac}`}
                            defaultValue={s.name}
                            maxLength={64}
                            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                            onBlur={(e) => {
                              const v = e.target.value.trim();
                              if (v && v !== s.name) patch(s.id, { name: v }, `บันทึกชื่อ “${v}” แล้ว`);
                            }}
                            className="w-full min-w-[10rem] rounded-md border border-slate-300 px-2 py-1"
                          />
                        </td>
                        <td data-label="MAC"><code>{s.mac}</code></td>
                        <td data-label="ห้อง">{roomName(s.room_id)}</td>
                        <td data-label="ค่าล่าสุด">{formatTemp(l?.temp ?? null)}</td>
                        <td data-label="เห็นล่าสุด">
                          {l?.ts ? <span title={formatDateTime(l.ts)}>{formatAgo(l.ts)}</span> : 'ไม่มีข้อมูล'}
                        </td>
                        <td data-label="สถานะ">
                          <select
                            aria-label={`สถานะ ${s.mac}`}
                            value={s.state}
                            onChange={(e) => changeState(s, e.target.value)}
                            className="rounded-md border border-slate-300 bg-white px-2 py-1"
                          >
                            {Object.entries(STATE_LABEL).map(([v, label]) => (
                              <option key={v} value={v} disabled={v === 'active' && s.room_id == null}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>

          <section className="bg-white rounded-xl shadow p-4">
            <h2 className="font-medium mb-2">Gateway</h2>
            {gateways.length === 0 ? (
              <p className="text-sm text-slate-500">ยังไม่มี gateway ส่งข้อมูลเข้ามา</p>
            ) : (
              <table className="data-table table-stack">
                <thead>
                  <tr><th>Topic</th><th>สถานะ</th><th>เห็นล่าสุด</th></tr>
                </thead>
                <tbody>
                  {gateways.map((g) => (
                    <tr key={g.id}>
                      <td data-label="Topic">{g.topic}</td>
                      <td data-label="สถานะ">
                        <StatusBadge tone={g.online ? 'ok' : 'danger'}>{g.online ? 'ออนไลน์' : 'ออฟไลน์'}</StatusBadge>
                      </td>
                      <td data-label="เห็นล่าสุด">{g.last_seen ? formatDateTime(g.last_seen) : 'ไม่มีข้อมูล'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
      {confirmDialog}
    </div>
  );
}
