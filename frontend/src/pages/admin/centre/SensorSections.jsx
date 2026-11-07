import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../../api.js';
import { errorMessage } from '../../../lib/errors.js';
import { formatAgo, formatDateTime, formatTemp } from '../../../lib/format.js';
import StatusBadge from '../../../components/StatusBadge.jsx';
import LoadingState from '../../../components/LoadingState.jsx';
import EmptyState from '../../../components/EmptyState.jsx';
import Notice from '../../../components/Notice.jsx';
import Field, { inputClass } from '../../../components/Field.jsx';
import { useConfirm } from '../../../components/ConfirmDialog.jsx';
import { toast } from '../../../components/Toast.jsx';
import { useCanEdit } from '../../../auth/useCanEdit.js';

const LOW_BATTERY = 20;
const linkBtn = 'rounded-md border border-slate-300 px-2 py-1 hover:bg-slate-50 whitespace-nowrap';

// Sensors of one centre + sensors not bound to any centre yet + sensors switched off while not in any centre
// ("ไม่ใช้", e.g. a neighbour's sensor the gateway hears), with the latest reading of each.
export function useCentreSensors(roomId) {
  const [data, setData] = useState({ mine: null, unassigned: null, ignored: null, latest: {} });
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    try {
      const [mine, unassigned, disabled, latest] = await Promise.all([
        apiFetch(`/api/sensors?roomId=${roomId}`),
        apiFetch('/api/sensors?state=unassigned'),
        apiFetch('/api/sensors?state=disabled'),
        apiFetch('/api/readings/latest'),
      ]);
      setData({
        mine: mine.sensors ?? [],
        unassigned: unassigned.sensors ?? [],
        ignored: (disabled.sensors ?? []).filter((x) => x.room_id == null),
        latest: Object.fromEntries((latest.sensors ?? []).map((x) => [x.sensorId, x])),
      });
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [roomId]);
  useEffect(() => {
    load();
  }, [load]);
  return { ...data, error, reload: load };
}

async function patchSensor(id, body) {
  return apiFetch(`/api/sensors/${id}`, { method: 'PATCH', body });
}

function Connection({ l }) {
  if (!l?.ts) return <StatusBadge tone="offline">ไม่มีข้อมูล</StatusBadge>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <StatusBadge tone={l.online ? 'ok' : 'offline'}>{l.online ? 'ออนไลน์' : 'ออฟไลน์'}</StatusBadge>
      <span className="text-xs text-slate-500" title={formatDateTime(l.ts)}>{formatAgo(l.ts)}</span>
    </span>
  );
}

function Battery({ value }) {
  if (value == null) return <span className="text-slate-500">ไม่มีข้อมูล</span>;
  return value < LOW_BATTERY ? <StatusBadge tone="warning">{`${value}% ใกล้หมด`}</StatusBadge> : <span>{value}%</span>;
}

function stateBadge(s) {
  if (s.state === 'disabled') return <StatusBadge tone="neutral">ปิดใช้งาน</StatusBadge>;
  if (s.state !== 'active') return <StatusBadge tone="warning">ยังไม่เปิดใช้</StatusBadge>;
  if (s.x_m == null || s.y_m == null) return <StatusBadge tone="info">ใช้งาน · ยังไม่วางบนผัง</StatusBadge>;
  return <StatusBadge tone="ok">ใช้งาน</StatusBadge>;
}

// เซนเซอร์ของศูนย์: rename, enable/disable, move out of the centre, links to calibration and the floor plan.
export function CentreSensors({ room, sensors, latest, onChanged }) {
  const [error, setError] = useState(null);
  const [confirm, confirmDialog] = useConfirm();
  const canEdit = useCanEdit();

  async function run(id, body, done) {
    setError(null);
    try {
      await patchSensor(id, body);
      toast(done);
      await onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function disable(s) {
    const ok = await confirm({
      title: `ปิดใช้งาน “${s.name}”?`,
      message: 'เซนเซอร์จะหายจากหน้าภาพรวมและผังห้อง และระบบจะไม่ตรวจกฎแจ้งเตือนของเซนเซอร์นี้ เปิดใช้งานกลับได้ภายหลัง',
      confirmLabel: 'ปิดใช้งาน',
    });
    if (ok) run(s.id, { state: 'disabled' }, `ปิดใช้งาน “${s.name}” แล้ว`);
  }

  async function moveOut(s) {
    const ok = await confirm({
      title: `ย้าย “${s.name}” ออกจากศูนย์นี้?`,
      message: `เซนเซอร์จะกลับไปอยู่ในรายการ “เซนเซอร์ใหม่ที่ยังไม่ผูก” ตำแหน่งบนผังของ${room.name}จะถูกล้าง ข้อมูลอุณหภูมิเดิมและค่า offset ยังอยู่ นำไปเพิ่มเข้าศูนย์อื่นได้`,
      confirmLabel: 'ย้ายออกจากศูนย์',
    });
    if (ok) run(s.id, { roomId: null, x_m: null, y_m: null, state: 'unassigned' }, `ย้าย “${s.name}” ออกจากศูนย์แล้ว`);
  }

  if (sensors === null) return <LoadingState />;
  return (
    <div className="space-y-2">
      {error && <Notice tone="error">{error}</Notice>}
      {sensors.length === 0 ? (
        <EmptyState title="ยังไม่มีเซนเซอร์ในศูนย์นี้">
          {canEdit ? 'เพิ่มจากรายการ “เซนเซอร์ใหม่ที่ยังไม่ผูก” ด้านล่าง' : 'ผู้ดูแลระบบเป็นผู้เพิ่มเซนเซอร์'}
        </EmptyState>
      ) : (
        <>
          {canEdit && <p className="text-xs text-slate-500">แก้ชื่อในช่องแล้วกด Enter (หรือคลิกที่อื่น) เพื่อบันทึก</p>}
          <table className="data-table table-stack">
            <thead>
              <tr><th>ชื่อ</th><th>MAC</th><th>ค่าล่าสุด</th><th>การเชื่อมต่อ</th><th>แบตเตอรี่</th><th>สถานะ</th><th><span className="sr-only">การจัดการ</span></th></tr>
            </thead>
            <tbody>
              {sensors.map((s) => {
                const l = latest[s.id];
                return (
                  <tr key={s.id} data-testid={`sensor-row-${s.id}`}>
                    <td data-label="ชื่อ">
                      {!canEdit ? s.name : <input
                        aria-label={`ชื่อ ${s.mac}`}
                        defaultValue={s.name}
                        maxLength={64}
                        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (v && v !== s.name) run(s.id, { name: v }, `บันทึกชื่อ “${v}” แล้ว`);
                        }}
                        className="w-full min-w-[9rem] rounded-md border border-slate-300 px-2 py-1"
                      />}
                    </td>
                    <td data-label="MAC"><code className="text-xs">{s.mac}</code></td>
                    <td data-label="ค่าล่าสุด">{s.state === 'disabled' ? '-' : formatTemp(l?.temp ?? null)}</td>
                    <td data-label="การเชื่อมต่อ">{s.state === 'disabled' ? '-' : <Connection l={l} />}</td>
                    <td data-label="แบตเตอรี่">{s.state === 'disabled' ? '-' : <Battery value={l?.battery ?? null} />}</td>
                    <td data-label="สถานะ">{stateBadge(s)}</td>
                    <td data-label="" className="text-right">
                      <div className="flex flex-wrap justify-end gap-1 text-sm">
                        {canEdit && (s.state === 'active' ? (
                          <button type="button" aria-label={`ปิดใช้งาน ${s.name}`} onClick={() => disable(s)} className={linkBtn}>ปิดใช้งาน</button>
                        ) : (
                          <button type="button" aria-label={`เปิดใช้งาน ${s.name}`} onClick={() => run(s.id, { state: 'active' }, `เปิดใช้งาน “${s.name}” แล้ว`)} className={linkBtn}>เปิดใช้งาน</button>
                        ))}
                        {canEdit && <Link to={`/floorplan?roomId=${room.id}&placeSensor=${s.id}`} aria-label={`วางบนผัง ${s.name}`} className={linkBtn}>วางบนผัง</Link>}
                        <Link to={`/admin/sensors/${s.id}?tab=calibration`} aria-label={`Calibration ${s.name}`} className={linkBtn}>{canEdit ? 'Calibration' : 'ประวัติสอบเทียบ'}</Link>
                        <Link to={`/admin/sensors/${s.id}?tab=raw`} aria-label={`ข้อมูลดิบ ${s.name}`} className={linkBtn}>ข้อมูลดิบ</Link>
                        {canEdit && <button type="button" aria-label={`ย้ายออกจากศูนย์ ${s.name}`} onClick={() => moveOut(s)} className="rounded-md border border-red-300 text-red-700 px-2 py-1 hover:bg-red-50 whitespace-nowrap">ย้ายออกจากศูนย์</button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
      {confirmDialog}
    </div>
  );
}

function AddForm({ sensor, room, onDone, onCancel }) {
  const [name, setName] = useState(sensor.name ?? '');
  const [nameError, setNameError] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function save(e) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setNameError('กรุณาตั้งชื่อเซนเซอร์ เช่น “โต๊ะกลาง” หรือ “ใกล้ประตู”');
      return;
    }
    setNameError(null);
    setBusy(true);
    try {
      await patchSensor(sensor.id, { name: name.trim(), roomId: room.id, state: 'active' });
      onDone(name.trim());
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form noValidate onSubmit={save} className="mt-3 grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 items-start">
      <Field label="ชื่อเซนเซอร์" hint="ตั้งตามตำแหน่งที่ติด เพื่อให้หาเจอง่าย" error={nameError}>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={64} className={inputClass} />
      </Field>
      <div className="flex gap-2 sm:pt-6">
        <button type="submit" disabled={busy} className="rounded-md bg-sky-600 text-white px-3 py-1.5 font-medium hover:bg-sky-700 disabled:opacity-50">
          {`เพิ่มเข้า${room.name}`}
        </button>
        <button type="button" onClick={onCancel} className="rounded-md border border-slate-300 px-3 py-1.5">ยกเลิก</button>
      </div>
      {error && <p role="alert" className="text-sm text-red-600 sm:col-span-2">{error}</p>}
    </form>
  );
}

// เซนเซอร์ใหม่ที่ยังไม่ผูก: name it and add it to this centre (roomId + state active), then place it on the plan.
export function NewSensors({ room, sensors, latest, onChanged }) {
  const [adding, setAdding] = useState(null);
  const [added, setAdded] = useState(null);
  const [error, setError] = useState(null);
  const [confirm, confirmDialog] = useConfirm();
  const canEdit = useCanEdit();

  async function ignore(s) {
    const ok = await confirm({
      title: `ไม่ใช้เซนเซอร์ ${s.mac}?`,
      message: 'ใช้กับเซนเซอร์ที่ไม่ได้ติดในศูนย์ของเรา (เช่น ของห้องข้าง ๆ ที่ gateway รับสัญญาณได้) เซนเซอร์จะไม่แสดงเป็นเซนเซอร์ใหม่อีกและระบบจะไม่ตรวจกฎแจ้งเตือนของเซนเซอร์นี้ เพิ่มเข้าศูนย์ภายหลังได้จากหัวข้อ “เซนเซอร์ที่ไม่ใช้”',
      confirmLabel: 'ไม่ใช้เซนเซอร์นี้',
    });
    if (!ok) return;
    setError(null);
    try {
      await patchSensor(s.id, { state: 'disabled' });
      toast(`ย้าย ${s.mac} ไปที่ “เซนเซอร์ที่ไม่ใช้” แล้ว`);
      await onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (sensors === null) return <LoadingState />;
  return (
    <div className="space-y-2">
      {error && <Notice tone="error">{error}</Notice>}
      {added && (
        <Notice tone="success">
          <div role="status" className="space-y-2">
            <p className="font-medium">{`เพิ่ม “${added.name}” เข้า${room.name}แล้ว`}</p>
            <p>ขั้นต่อไป: วางตำแหน่งเซนเซอร์บนผังห้อง เพื่อให้แผนที่ความร้อนและการวิเคราะห์แอร์ใช้ค่าจากเซนเซอร์นี้ได้</p>
            <div className="flex flex-wrap gap-2">
              <Link to={`/floorplan?roomId=${room.id}&placeSensor=${added.id}`} className="rounded-md bg-sky-600 text-white px-3 py-1 font-medium hover:bg-sky-700">วางบนผังตอนนี้</Link>
              <Link to={`/admin/sensors/${added.id}?tab=calibration`} className="rounded-md border border-slate-300 bg-white px-3 py-1 hover:bg-slate-50">Calibration (ไม่บังคับ)</Link>
              <button type="button" onClick={() => setAdded(null)} className="rounded-md border border-slate-300 bg-white px-3 py-1 hover:bg-slate-50">ไว้ทีหลัง</button>
            </div>
          </div>
        </Notice>
      )}
      {sensors.length === 0 ? (
        <p className="text-sm text-slate-500">ไม่มีเซนเซอร์ใหม่ — เมื่อเปิดเซนเซอร์ตัวใหม่ใกล้ gateway ระบบจะแสดง MAC ที่นี่ภายในไม่กี่นาที</p>
      ) : (
        <>
          <p className="text-sm text-amber-900">{canEdit ? 'ระบบพบเซนเซอร์ที่ยังไม่อยู่ในศูนย์ใด ดูค่าอุณหภูมิล่าสุดเพื่อยืนยันว่าเป็นตัวที่ติดในศูนย์นี้ แล้วกด “เพิ่มเข้าศูนย์นี้”' : 'ระบบพบเซนเซอร์ที่ยังไม่อยู่ในศูนย์ใด — ผู้ดูแลระบบเป็นผู้เพิ่มเข้าศูนย์'}</p>
          <ul className="space-y-2">
            {sensors.map((s) => {
              const l = latest[s.id];
              return (
                <li key={s.id} className="rounded-lg border border-slate-200 bg-white p-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <code>{s.mac}</code>
                    <span>{formatTemp(l?.temp ?? null)}</span>
                    <Connection l={l} />
                    {canEdit && adding !== s.id && (
                      <span className="ml-auto flex flex-wrap gap-1">
                        <button
                          type="button"
                          aria-label={`เพิ่มเข้าศูนย์นี้ ${s.mac}`}
                          onClick={() => setAdding(s.id)}
                          className="rounded-md border border-sky-600 text-sky-700 px-2 py-1 text-sm hover:bg-sky-50"
                        >
                          เพิ่มเข้าศูนย์นี้
                        </button>
                        <button
                          type="button"
                          aria-label={`ไม่ใช้เซนเซอร์นี้ ${s.mac}`}
                          onClick={() => ignore(s)}
                          className={`${linkBtn} text-sm text-slate-700`}
                        >
                          ไม่ใช้เซนเซอร์นี้
                        </button>
                      </span>
                    )}
                  </div>
                  {adding === s.id && (
                    <AddForm
                      sensor={s}
                      room={room}
                      onCancel={() => setAdding(null)}
                      onDone={async (name) => {
                        setAdding(null);
                        setAdded({ id: s.id, name });
                        toast(`เพิ่ม “${name}” เข้าศูนย์แล้ว`);
                        await onChanged();
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {confirmDialog}
    </div>
  );
}

// เซนเซอร์ที่ไม่ใช้: switched off while not in any centre. Listed so that nothing gets lost; adding one to this
// centre sets roomId + state active, like a new sensor.
export function IgnoredSensors({ room, sensors, latest, onChanged }) {
  const [adding, setAdding] = useState(null);
  const canEdit = useCanEdit();

  if (sensors === null) return <LoadingState />;
  if (sensors.length === 0) {
    return <p className="text-sm text-slate-500">ไม่มี — เซนเซอร์ที่กด “ไม่ใช้เซนเซอร์นี้” จะมาอยู่ที่นี่</p>;
  }
  return (
    <ul className="space-y-2">
      {sensors.map((s) => (
        <li key={s.id} className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-center gap-3">
            <code>{s.mac}</code>
            <span>{formatTemp(latest[s.id]?.temp ?? null)}</span>
            <Connection l={latest[s.id]} />
            {canEdit && adding !== s.id && (
              <button
                type="button"
                aria-label={`เพิ่มเข้าศูนย์นี้ ${s.mac}`}
                onClick={() => setAdding(s.id)}
                className="ml-auto rounded-md border border-sky-600 text-sky-700 px-2 py-1 text-sm hover:bg-sky-50"
              >
                เพิ่มเข้าศูนย์นี้
              </button>
            )}
          </div>
          {adding === s.id && (
            <AddForm
              sensor={s}
              room={room}
              onCancel={() => setAdding(null)}
              onDone={async (name) => {
                setAdding(null);
                toast(`เพิ่ม “${name}” เข้าศูนย์แล้ว`);
                await onChanged();
              }}
            />
          )}
        </li>
      ))}
    </ul>
  );
}
