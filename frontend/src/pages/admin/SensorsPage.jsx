import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatAgo, formatTemp } from '../../lib/format.js';
import { formatMac, macError, normalizeMac } from '../../lib/mac.js';
import PageHeader from '../../components/PageHeader.jsx';
import Notice from '../../components/Notice.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import Field, { inputClass } from '../../components/Field.jsx';
import { useCanEdit } from '../../auth/useCanEdit.js';
import { SensorSwitchButton } from './SensorLifecycle.jsx';
import SensorRowActions from './SensorRowActions.jsx';
import { SignalLabel, BatteryLabel } from '../../components/SensorHealth.jsx';
import SensorNameLink from '../../components/SensorNameLink.jsx';
import WipeHistoryOption, { useSensorHistory } from '../../components/WipeHistoryOption.jsx';
import { sortSensors } from '../../lib/sensorOrder.js';
import { NEVER_REPORTED } from '../../lib/sensorStatusText.js';

const btn = 'rounded-md bg-sky-600 text-white px-3 py-1.5 font-medium hover:bg-sky-700 disabled:opacity-50';
const btnGhost = 'rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-50';

export const STATE_LABEL = { active: 'ใช้งาน', unassigned: 'ยังไม่ได้เพิ่ม', disabled: 'ปิดใช้ชั่วคราว' };

// Add a sensor by name + MAC + centre, then offer calibration now or later.
// prefill: { mac, name, n } — name = the label the gateway gave it (same as the centre page's add form); n changes on every "เพิ่มเข้าระบบ" click so the same MAC can be re-filled
export function AddSensorForm({ rooms, sensors = [], prefill = null, initialRoomId = '', onAdded }) {
  const [name, setName] = useState('');
  const [mac, setMac] = useState(prefill?.mac ?? '');
  const nameRef = useRef(null);
  const [roomId, setRoomId] = useState(initialRoomId ? String(initialRoomId) : '');
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(null);
  const [wipe, setWipe] = useState({ query: null, on: false });
  const navigate = useNavigate();
  // a MAC that already has history (a rediscovered sensor, or one that existed before): offer to start clean
  const historyQuery = macError(mac) ? null : `mac=${normalizeMac(mac)}`;
  const history = useSensorHistory(historyQuery);
  const wipeOn = Boolean(history) && wipe.query === historyQuery && wipe.on;

  useEffect(() => {
    if (!prefill) return;
    setMac(prefill.mac);
    if (prefill.name) setName(prefill.name);
    nameRef.current?.focus();
  }, [prefill]);

  // only sensors already added count (a discovered one is named after its label, often the same "MI_X"), never the one being added
  const dupName = name.trim() && sensors.some((s) => s.registered !== 0 && s.mac !== normalizeMac(mac)
    && s.name === name.trim() && String(s.room_id ?? '') === roomId);

  const macErr = touched ? macError(mac) : null;
  const nameErr = touched && !name.trim() ? 'กรุณาตั้งชื่อเซนเซอร์' : null;

  async function submit(e) {
    e.preventDefault();
    setTouched(true);
    setError(null);
    if (macError(mac) || !name.trim()) return;
    setBusy(true);
    try {
      const body = { name: name.trim(), mac: normalizeMac(mac), roomId: roomId ? Number(roomId) : null, ...(wipeOn && { wipeHistory: true }) };
      let d;
      try {
        d = await apiFetch('/api/sensors', { method: 'POST', body });
      } catch (err) {
        // the gateway already heard this MAC (state unassigned): adopt that row instead of failing
        if (err.status !== 409 || err.body?.state !== 'unassigned' || !err.body?.sensorId) throw err;
        const patch = { name: body.name, ...(body.roomId ? { roomId: body.roomId, state: 'active' } : {}), ...(wipeOn && { wipeHistory: true }) };
        d = await apiFetch(`/api/sensors/${err.body.sensorId}`, { method: 'PATCH', body: patch });
      }
      setAdded(d.sensor);
      onAdded?.(d.sensor);
    } catch (err) {
      if (err.status === 409 && err.body?.state === 'disabled') {
        setError({ text: 'MAC นี้มีอยู่ในระบบแล้ว แต่เซนเซอร์ตัวนั้นปิดใช้ชั่วคราวอยู่ — เปิดใช้ได้ที่หน้ารายละเอียด', sensorId: err.body.sensorId, link: 'ไปเปิดใช้' });
      } else if (err.status === 409) {
        setError({ text: 'MAC นี้มีอยู่ในระบบแล้ว', sensorId: err.body?.sensorId, link: 'ดูเซนเซอร์ตัวนั้น' });
      }
      else setError({ text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  // every new sensor starts from a clean form: the centre too (it used to keep the previous one, so the next sensor went to the wrong centre)
  function reset() {
    setAdded(null);
    setName('');
    setMac('');
    setRoomId('');
    setTouched(false);
  }

  const addedCentre = added?.room_id != null ? (rooms.find((r) => r.id === added.room_id)?.name ?? `ศูนย์ ${added.room_id}`) : null;

  if (added) {
    return (
      <section aria-label="สอบเทียบตอนนี้หรือไม่" className="bg-white rounded-xl shadow p-4 space-y-3">
        <Notice tone="success"><span role="status">{`เพิ่ม “${added.name}” (${formatMac(added.mac)}) ${addedCentre ? `ในศูนย์ ${addedCentre} แล้ว` : 'แล้ว · ยังไม่ระบุศูนย์'}`}</span></Notice>
        <h2 className="font-medium">สอบเทียบตอนนี้หรือไม่?</h2>
        <p className="text-sm text-slate-600">
          ไม่บังคับ — เซนเซอร์ใช้งานได้ทันทีด้วย offset = 0 และกลับมาสอบเทียบภายหลังได้ที่หน้ารายละเอียดเซนเซอร์
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} onClick={() => navigate(`/admin/sensors/${added.id}?tab=calibration`)}>สอบเทียบตอนนี้</button>
          <button type="button" className={btnGhost} onClick={reset}>ข้ามไปก่อน (สอบเทียบภายหลังได้)</button>
          {added.room_id != null && (
            <Link to={`/floorplan?roomId=${added.room_id}&placeSensor=${added.id}`} className={btnGhost}>วางบนผัง</Link>
          )}
        </div>
      </section>
    );
  }

  return (
    <form onSubmit={submit} noValidate aria-label="เพิ่มเซนเซอร์" className="bg-white rounded-xl shadow p-4 space-y-3">
      <h2 className="font-medium">เพิ่มเซนเซอร์</h2>
      {error && (
        <Notice tone="error">
          {error.text}
          {error.sensorId && <> · <Link className="underline" to={`/admin/sensors/${error.sensorId}`}>{error.link}</Link></>}
        </Notice>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="ชื่อเซนเซอร์" hint={dupName ? 'มีเซนเซอร์ชื่อนี้ในศูนย์เดียวกันแล้ว — ตั้งชื่อให้ต่างกันจะแยกได้ง่ายกว่า' : 'เช่น โต๊ะกลาง, มุมหน้าต่าง'} error={nameErr}>
          <input ref={nameRef} className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={64} />
        </Field>
        <Field label="MAC" hint="ดูได้ที่หลังเซนเซอร์หรือจากรายการด้านล่าง" error={macErr}>
          <input className={`${inputClass} font-mono`} value={mac} onChange={(e) => setMac(e.target.value)} placeholder="เช่น A4:C1:38:XX:XX:XX" />
        </Field>
        <Field label="ศูนย์" hint="เว้นว่างได้ ถ้ายังไม่ได้ติดตั้ง">
          <select className={inputClass} value={roomId} onChange={(e) => setRoomId(e.target.value)}>
            <option value="">-- ยังไม่ระบุศูนย์ --</option>
            {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </Field>
      </div>
      <WipeHistoryOption info={history} checked={wipeOn} onChange={(on) => setWipe({ query: historyQuery, on })} />
      <button type="submit" className={btn} disabled={busy}>{busy ? 'กำลังบันทึก...' : 'บันทึกเซนเซอร์'}</button>
    </form>
  );
}

// สถานะ of one sensor, the same badge on the list and the centre page.
export function SensorStatus({ sensor, latest }) {
  if (sensor.state === 'disabled') return <StatusBadge tone="neutral">{STATE_LABEL.disabled}</StatusBadge>;
  if (sensor.state === 'unassigned') return <StatusBadge tone="info">ยังไม่ติดตั้ง</StatusBadge>;
  if (latest?.neverReported) return <StatusBadge tone="never">{NEVER_REPORTED}</StatusBadge>;
  return latest?.online ? <StatusBadge tone="ok">ออนไลน์</StatusBadge> : <StatusBadge tone="offline">ออฟไลน์</StatusBadge>;
}

export function calibrationText(s) {
  // only a calibrated sensor says anything; "ยังไม่สอบเทียบ" on every row was noise
  return s.calibrated_at != null ? `offset ${Number(s.offset_c ?? 0).toFixed(2)} °C` : <span className="text-slate-400">-</span>;
}

export default function SensorsPage() {
  const [params, setParams] = useSearchParams();
  const [sensors, setSensors] = useState(null);
  const [rooms, setRooms] = useState([]);
  const [latest, setLatest] = useState({});
  const [error, setError] = useState(null);
  const [roomFilter, setRoomFilter] = useState('all');
  const [prefill, setPrefill] = useState(null);
  const canEdit = useCanEdit();

  const load = useCallback(() => {
    setError(null);
    return Promise.all([apiFetch('/api/sensors'), apiFetch('/api/rooms'), apiFetch('/api/readings/latest').catch(() => ({ sensors: [] }))])
      .then(([s, r, l]) => {
        setSensors(s.sensors ?? []);
        setRooms(r.rooms ?? []);
        setLatest(Object.fromEntries((l.sensors ?? []).map((x) => [x.sensorId, x])));
      })
      .catch(() => setError('โหลดรายการเซนเซอร์ไม่สำเร็จ'));
  }, []);
  useEffect(() => { load(); }, [load]);

  const roomName = useMemo(() => Object.fromEntries(rooms.map((r) => [r.id, r.name])), [rooms]);
  // heard by the gateway but never added by an admin (registered = 0)
  const discovered = sortSensors(sensors ?? []).filter((s) => s.state === 'unassigned' && s.room_id == null && !s.registered);
  const listed = sortSensors(sensors ?? []).filter((s) => !discovered.includes(s)).filter((s) => {
    if (roomFilter === 'all') return true;
    if (roomFilter === 'none') return s.room_id == null;
    return String(s.room_id) === roomFilter;
  });

  function addDiscovered(s) {
    setPrefill((p) => ({ mac: formatMac(s.mac), name: s.name ?? '', n: (p?.n ?? 0) + 1 }));
    document.getElementById('add-sensor')?.scrollIntoView?.({ behavior: 'smooth' });
  }

  return (
    <div className="space-y-4">
      <PageHeader title="เซนเซอร์" description={canEdit ? 'เพิ่มเซนเซอร์ด้วยชื่อและ MAC เลือกศูนย์ ดูข้อมูลดิบ และสอบเทียบ (ทำตอนเพิ่มหรือภายหลังก็ได้)' : 'ดูรายการเซนเซอร์ ข้อมูลดิบ และประวัติการสอบเทียบ (ดูได้อย่างเดียว — การเพิ่ม/แก้ไขทำได้เฉพาะผู้ดูแลระบบ)'} />
      {error && <Notice tone="error" onRetry={load}>{error}</Notice>}
      {sensors === null ? (!error && <LoadingState />) : (
        <>
          {canEdit && <div id="add-sensor">
            <AddSensorForm rooms={rooms} sensors={sensors} prefill={prefill} initialRoomId={params.get('roomId') ?? ''} onAdded={() => { setPrefill(null); if (params.get('roomId')) setParams({}, { replace: true }); load(); }} />
          </div>}

          {discovered.length > 0 && (
            <section aria-label="พบเซนเซอร์ใหม่" className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2">
              <h2 className="font-medium">พบเซนเซอร์ใหม่</h2>
              {canEdit && <p className="text-sm text-slate-600">เซนเซอร์ที่ gateway พบแต่ยังไม่ได้เพิ่ม — กด “เพิ่มเข้าระบบ” ถ้าเป็นของเรา ถ้าเป็นของห้องอื่นให้ “ปิดใช้ชั่วคราว” (ลบเซนเซอร์ทำที่หน้ารายละเอียด)</p>}
              <ul className="divide-y divide-amber-200">
                {discovered.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-1.5 text-sm">
                    <SensorNameLink sensor={s} forceMac />
                    <span className="text-slate-600">{latest[s.id]?.temp != null ? formatTemp(latest[s.id].temp) : 'ยังไม่มีค่า'}</span>
                    {canEdit && (
                      <span className="ml-auto flex flex-wrap gap-1.5">
                        <button type="button" className={btnGhost} aria-label={`เพิ่มเข้าระบบ ${formatMac(s.mac)}`} onClick={() => addDiscovered(s)}>เพิ่มเข้าระบบ</button>
                        <SensorSwitchButton sensor={s} onChanged={load} />
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="bg-white rounded-xl shadow p-4 space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <h2 className="font-medium">เซนเซอร์ทั้งหมด ({listed.length})</h2>
              <label className="text-sm">ศูนย์
                <select aria-label="กรองตามศูนย์" className="ml-2 rounded-md border border-slate-300 px-2 py-1" value={roomFilter} onChange={(e) => setRoomFilter(e.target.value)}>
                  <option value="all">ทุกศูนย์</option>
                  {rooms.map((r) => <option key={r.id} value={String(r.id)}>{r.name}</option>)}
                  <option value="none">ยังไม่ระบุศูนย์</option>
                </select>
              </label>
            </div>
            {listed.length === 0 ? <EmptyState title="ยังไม่มีเซนเซอร์">{canEdit ? 'เพิ่มด้วยฟอร์มด้านบน' : 'ผู้ดูแลระบบเป็นผู้เพิ่มเซนเซอร์'}</EmptyState> : (
              <div className="overflow-x-auto"><table className="data-table table-stack sensor-cards">
                <thead>
                  <tr>
                    <th>ชื่อ</th><th>MAC</th><th>ศูนย์</th><th>สถานะ</th><th>ค่าล่าสุด</th><th>แบตเตอรี่</th><th>สัญญาณ</th><th className="hide-mobile">สอบเทียบ</th><th><span className="sr-only">การจัดการ</span></th>
                  </tr>
                </thead>
                <tbody>
                  {listed.map((s) => {
                    const l = latest[s.id];
                    const centre = s.room_id != null ? (roomName[s.room_id] ?? `ศูนย์ ${s.room_id}`) : 'ยังไม่ระบุ';
                    return (
                      <tr key={s.id} data-testid={`sensor-row-${s.id}`}>
                        <td data-label="ชื่อ"><SensorNameLink sensor={s} truncate /></td>
                        <td data-label="MAC" className="font-mono text-xs sm:text-sm whitespace-nowrap">{formatMac(s.mac)}</td>
                        <td data-label="ศูนย์"><span className="block max-w-[11rem] truncate" title={centre}>{centre}</span></td>
                        <td data-label="สถานะ" className="whitespace-nowrap"><SensorStatus sensor={s} latest={l} /></td>
                        <td data-label="ค่าล่าสุด" className="whitespace-nowrap">{l?.temp != null ? <span>{formatTemp(l.temp)} <span className="text-xs text-slate-500">{formatAgo(l.ts)}</span></span> : '-'}</td>
                        <td data-label="แบตเตอรี่" className="whitespace-nowrap"><BatteryLabel value={l?.battery} /></td>
                        <td data-label="สัญญาณ" className="whitespace-nowrap"><SignalLabel rssi={l?.rssi} /></td>
                        <td data-label="สอบเทียบ" data-testid="calibration-cell" className="whitespace-nowrap hide-mobile">{calibrationText(s)}</td>
                        <td data-label="" className="sm:text-right"><SensorRowActions sensor={s} canEdit={canEdit} onChanged={load} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table></div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
