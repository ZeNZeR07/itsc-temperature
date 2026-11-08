import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../../api.js';
import { errorMessage } from '../../../lib/errors.js';
import { formatAgo, formatDateTime, formatTemp } from '../../../lib/format.js';
import { formatMac } from '../../../lib/mac.js';
import SensorNameLink from '../../../components/SensorNameLink.jsx';
import RowMenu from '../../../components/RowMenu.jsx';
import { SignalLabel, BatteryLabel } from '../../../components/SensorHealth.jsx';
import StatusBadge from '../../../components/StatusBadge.jsx';
import LoadingState from '../../../components/LoadingState.jsx';
import EmptyState from '../../../components/EmptyState.jsx';
import Notice from '../../../components/Notice.jsx';
import Field, { inputClass } from '../../../components/Field.jsx';
import { useConfirm } from '../../../components/ConfirmDialog.jsx';
import { toast } from '../../../components/Toast.jsx';
import { useCanEdit } from '../../../auth/useCanEdit.js';
import { SensorSwitchButton, useSensorSwitch } from '../SensorLifecycle.jsx';
import { SensorStatus, calibrationText } from '../SensorsPage.jsx';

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

function Connection({ l, sensor }) {
  if (sensor?.state === 'disabled') return <StatusBadge tone="neutral">ปิดใช้ชั่วคราว</StatusBadge>;
  if (!l?.ts) return <StatusBadge tone="offline">ไม่มีข้อมูล</StatusBadge>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <StatusBadge tone={l.online ? 'ok' : 'offline'}>{l.online ? 'ออนไลน์' : 'ออฟไลน์'}</StatusBadge>
      <span className="text-xs text-slate-500" title={formatDateTime(l.ts)}>{formatAgo(l.ts)}</span>
    </span>
  );
}

// One row's actions: the single primary button (admin: วางบนผัง) + "⋯" with the rest. No delete here (detail page only).
function SensorRowActions({ room, sensor, canEdit, onMoveOut, onChanged }) {
  const sw = useSensorSwitch(sensor, onChanged);
  const base = `/admin/sensors/${sensor.id}`;
  const placed = sensor.x_m != null && sensor.y_m != null;
  return (
    <div className="inline-flex items-center justify-end gap-1.5">
      {canEdit && <Link to={`/floorplan?roomId=${room.id}&placeSensor=${sensor.id}`} aria-label={`${placed ? 'ย้ายบนผัง' : 'วางบนผัง'} ${sensor.name}`} className={linkBtn}>{placed ? 'ย้ายบนผัง' : 'วางบนผัง'}</Link>}
      <RowMenu
        label={`เมนูเพิ่มเติม ${sensor.name}`}
        items={[
          { label: canEdit ? 'Calibration' : 'ประวัติสอบเทียบ', to: `${base}?tab=calibration` },
          { label: 'ข้อมูลดิบ', to: `${base}?tab=raw` },
          canEdit && { label: sw.label, onClick: sw.toggle, disabled: sw.busy },
          canEdit && { label: 'ย้ายออกจากศูนย์', onClick: onMoveOut, danger: true },
        ]}
      />
      {sw.error && <span role="alert" className="basis-full text-xs text-red-600">{sw.error}</span>}
      {sw.dialog}
    </div>
  );
}

// เซนเซอร์ของศูนย์: same columns as /admin/sensors. Rename, switch off and delete live on the detail page.
export function CentreSensors({ room, sensors, latest, onChanged }) {
  const [error, setError] = useState(null);
  const [confirm, confirmDialog] = useConfirm();
  const canEdit = useCanEdit();

  async function moveOut(s) {
    const ok = await confirm({
      title: `ย้าย “${s.name}” ออกจากศูนย์นี้?`,
      message: `เซนเซอร์จะกลับไปอยู่ในรายการ “พบเซนเซอร์ใหม่” ตำแหน่งบนผังของ${room.name}จะถูกล้าง ข้อมูลอุณหภูมิเดิมและค่า offset ยังอยู่ นำไปเพิ่มเข้าศูนย์อื่นได้`,
      confirmLabel: 'ย้ายออกจากศูนย์',
    });
    if (!ok) return;
    setError(null);
    try {
      await patchSensor(s.id, { roomId: null, x_m: null, y_m: null, state: 'unassigned' });
      toast(`ย้าย “${s.name}” ออกจากศูนย์แล้ว`);
      await onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (sensors === null) return <LoadingState />;
  return (
    <div className="space-y-2">
      {error && <Notice tone="error">{error}</Notice>}
      {sensors.length === 0 ? (
        <EmptyState title="ยังไม่มีเซนเซอร์ในศูนย์นี้">
          {canEdit ? 'เพิ่มจากรายการ “พบเซนเซอร์ใหม่” ด้านล่าง' : 'ผู้ดูแลระบบเป็นผู้เพิ่มเซนเซอร์'}
        </EmptyState>
      ) : (
        <table className="data-table table-stack sensor-cards">
          <thead>
            <tr>
              <th>ชื่อ</th><th className="hide-mobile">MAC</th><th>สถานะ</th><th>ค่าล่าสุด</th><th>แบตเตอรี่</th><th>สัญญาณ</th><th className="hide-mobile">สอบเทียบ</th><th><span className="sr-only">การจัดการ</span></th>
            </tr>
          </thead>
          <tbody>
            {sensors.map((s) => {
              const l = latest[s.id];
              const off = s.state === 'disabled';
              const notPlaced = s.state === 'active' && (s.x_m == null || s.y_m == null);
              return (
                <tr key={s.id} data-testid={`sensor-row-${s.id}`}>
                  <td data-label="ชื่อ">
                    <div className="flex min-w-0 flex-col">
                      <SensorNameLink sensor={s} truncate />
                      {notPlaced && <span className="text-xs text-amber-700">ยังไม่วางบนผัง</span>}
                    </div>
                  </td>
                  <td data-label="MAC" className="whitespace-nowrap hide-mobile"><code className="text-xs">{formatMac(s.mac)}</code></td>
                  <td data-label="สถานะ" className="whitespace-nowrap"><SensorStatus sensor={s} latest={l} /></td>
                  <td data-label="ค่าล่าสุด" className="whitespace-nowrap">
                    {off || l?.temp == null ? '-' : <span>{formatTemp(l.temp)} <span className="text-xs text-slate-500" title={formatDateTime(l.ts)}>{formatAgo(l.ts)}</span></span>}
                  </td>
                  <td data-label="แบตเตอรี่" className="whitespace-nowrap">{off ? '-' : <BatteryLabel value={l?.battery} />}</td>
                  <td data-label="สัญญาณ" className="whitespace-nowrap">{off ? '-' : <SignalLabel rssi={l?.rssi} />}</td>
                  <td data-label="สอบเทียบ" className="whitespace-nowrap hide-mobile">{calibrationText(s)}</td>
                  <td data-label="" className="sm:text-right">
                    <SensorRowActions room={room} sensor={s} canEdit={canEdit} onMoveOut={() => moveOut(s)} onChanged={onChanged} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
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

// A sensor in no centre: its MAC is the title (link to the detail page), the gateway's label sits under it in grey.
function MacLink({ sensor }) {
  return <SensorNameLink sensor={sensor} forceMac />;
}

function AddToCentreButton({ sensor, onClick }) {
  return (
    <button type="button" aria-label={`เพิ่มเข้าศูนย์นี้ ${formatMac(sensor.mac)}`} onClick={onClick}
      className="rounded-md border border-sky-600 text-sky-700 px-2 py-1 text-sm whitespace-nowrap hover:bg-sky-50">เพิ่มเข้าศูนย์นี้</button>
  );
}

// พบเซนเซอร์ใหม่: name it and add it to this centre (roomId + state active), then place it on the plan.
export function NewSensors({ room, sensors, latest, onChanged }) {
  const [adding, setAdding] = useState(null);
  const [added, setAdded] = useState(null);
  const canEdit = useCanEdit();

  if (sensors === null) return <LoadingState />;
  return (
    <div className="space-y-2">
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
        <ul className="space-y-2">
          {sensors.map((s) => {
            const l = latest[s.id];
            return (
              <li key={s.id} className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <MacLink sensor={s} />
                  <span>{l?.temp == null ? '-' : formatTemp(l.temp)}</span>
                  <Connection l={l} sensor={s} />
                  {canEdit && adding !== s.id && (
                    <span className="ml-auto flex flex-wrap items-center gap-1.5">
                      <AddToCentreButton sensor={s} onClick={() => setAdding(s.id)} />
                      <SensorSwitchButton sensor={s} onChanged={onChanged} />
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
      )}
    </div>
  );
}

// เซนเซอร์ที่ปิดใช้: switched off while not in any centre. Listed so that nothing gets lost; adding one to this
// centre sets roomId + state active, like a new sensor; เปิดใช้ sends it back to พบเซนเซอร์ใหม่.
export function IgnoredSensors({ room, sensors, latest, onChanged }) {
  const [adding, setAdding] = useState(null);
  const canEdit = useCanEdit();

  if (sensors === null) return <LoadingState />;
  if (sensors.length === 0) {
    return <p className="text-sm text-slate-500">ไม่มี — เซนเซอร์ที่กด “ปิดใช้ชั่วคราว” ในหัวข้อ “พบเซนเซอร์ใหม่” จะมาอยู่ที่นี่</p>;
  }
  return (
    <ul className="space-y-2">
      {sensors.map((s) => (
        <li key={s.id} className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <MacLink sensor={s} />
            <span>{s.state === 'disabled' || latest[s.id]?.temp == null ? '-' : formatTemp(latest[s.id].temp)}</span>
            <Connection l={latest[s.id]} sensor={s} />
            {canEdit && adding !== s.id && (
              <span className="ml-auto flex flex-wrap items-center gap-1.5">
                <AddToCentreButton sensor={s} onClick={() => setAdding(s.id)} />
                <SensorSwitchButton sensor={s} onChanged={onChanged} />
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
