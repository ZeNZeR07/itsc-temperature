import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatAgo, formatDateTime } from '../../lib/format.js';
import { formatMac, sensorTitle, gatewayLabel } from '../../lib/mac.js';
import PageHeader from '../../components/PageHeader.jsx';
import Notice from '../../components/Notice.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import SimBadge from '../../components/SimBadge.jsx';
import { gatewayPath, gwLabel } from '../../lib/gateways.js';
import Field, { inputClass } from '../../components/Field.jsx';
import { toast } from '../../components/Toast.jsx';
import { Wizard, Compare } from '../CalibrationPage.jsx';
import CalibrationHistory from './CalibrationHistory.jsx';
import { formatOffset, isCalibrated, offsetExplain } from '../../lib/calibration.js';
import { SensorStatus } from './SensorsPage.jsx';
import { useCanEdit } from '../../auth/useCanEdit.js';
import { btnPrimary, btnSecondary } from '../../components/buttons.js';
import { SensorSwitchSection, SensorDangerZone } from './SensorLifecycle.jsx';
import { placeHref, placeLabel } from './SensorRowActions.jsx';
import { SignalLabel, BatteryLabel } from '../../components/SensorHealth.jsx';
import { usePublicSettings } from '../../hooks/usePublicSettings.js';
import ZoomableChart from '../../charts/ZoomableChart.jsx';
import { useChartZoom } from '../../charts/useChartZoom.js';
import { useFinerData } from '../../charts/useFinerData.js';
import { useIncidentMarks } from '../../charts/useIncidentMarks.js';
import { rowsExtent } from '../../charts/zoom.js';

const TABS = [
  { id: 'info', label: 'ข้อมูลเซนเซอร์' },
  { id: 'raw', label: 'ข้อมูลดิบ' },
  { id: 'calibration', label: 'สอบเทียบ' },
];
const btnGhost = 'rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-50';
const n2 = (v) => (v == null ? '-' : Number(v).toFixed(2));

// Same naming as the lists: a heard-only sensor is titled by its MAC, so the line under it carries the gateway's label instead.
function headerDescription(sensor, rooms) {
  const centre = rooms.find((r) => r.id === sensor.room_id)?.name ?? 'ยังไม่ระบุศูนย์';
  if (sensorTitle(sensor) === sensor.name) return `MAC ${formatMac(sensor.mac)} · ${centre}`;
  const label = gatewayLabel(sensor);
  return label ? `ป้ายจาก gateway ${label} · ${centre}` : centre;
}

// Battery / signal rows only when there is a value (a never-reported or disabled sensor has none: no rows of "-", same as the lists);
// the offset says "ยังไม่สอบเทียบ" until the sensor is calibrated ("0.00 °C" would read as calibrated with a zero offset).
function HealthFacts({ sensor, latest }) {
  const live = sensor.state !== 'disabled';
  const battery = live ? latest?.battery : null;
  const rssi = live ? latest?.rssi : null;
  return (
    <>
      {battery != null && <div><dt className="text-slate-500">แบตเตอรี่</dt><dd><BatteryLabel value={battery} /></dd></div>}
      {rssi != null && <div><dt className="text-slate-500">สัญญาณ</dt><dd><SignalLabel rssi={rssi} /></dd></div>}
      <div><dt className="text-slate-500">offset</dt><dd>{isCalibrated(sensor) ? formatOffset(sensor.offset_c) : <span className="text-slate-500">ยังไม่สอบเทียบ</span>}</dd></div>
    </>
  );
}

// Staff view: the same facts as plain text, nothing to edit.
function InfoReadOnly({ sensor, rooms, latest }) {
  return (
    <section className="bg-white rounded-xl shadow p-4 space-y-3" aria-label="ข้อมูลเซนเซอร์">
      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-sm">
        <div><dt className="text-slate-500">ชื่อเซนเซอร์</dt><dd>{sensor.name}</dd></div>
        <div><dt className="text-slate-500">MAC</dt><dd className="font-mono">{formatMac(sensor.mac)}</dd></div>
        <div><dt className="text-slate-500">ศูนย์</dt><dd>{rooms.find((r) => r.id === sensor.room_id)?.name ?? 'ยังไม่ระบุศูนย์'}</dd></div>
        <div><dt className="text-slate-500">สถานะ</dt><dd><SensorStatus sensor={sensor} latest={latest} /></dd></div>
        <HealthFacts sensor={sensor} latest={latest} />
        <div><dt className="text-slate-500">ตำแหน่งบนผัง</dt><dd>{sensor.x_m != null ? `x ${n2(sensor.x_m)} · y ${n2(sensor.y_m)} m` : 'ยังไม่วาง'}</dd></div>
      </dl>
      <p className="text-xs text-slate-500">ดูได้อย่างเดียว — การแก้ไขทำได้เฉพาะผู้ดูแลระบบ</p>
    </section>
  );
}

// Which gateway(s) hear this sensor (RSSI = signal strength; closer to 0 is stronger). A sensor heard by two gateways is stored once,
// from whichever arrives first; the one marked "gateway หลัก" is the one with the best signal (a label, not a filter).
function GatewaysHearing({ sensorId }) {
  const canEdit = useCanEdit();
  const [rows, setRows] = useState(null);
  useEffect(() => {
    let live = true;
    apiFetch(`/api/sensors/${sensorId}/gateways`).then((d) => live && setRows(d.gateways ?? [])).catch(() => live && setRows([]));
    return () => { live = false; };
  }, [sensorId]);
  return (
    <section aria-label="Gateway ที่ได้ยินเซนเซอร์นี้" className="bg-white rounded-xl shadow p-4 space-y-2">
      <h2 className="font-medium">Gateway ที่ได้ยินเซนเซอร์นี้</h2>
      {rows === null ? <LoadingState /> : rows.length === 0 ? (
        <p className="text-sm text-slate-500">ยังไม่มี gateway ได้ยินเซนเซอร์นี้ — ใส่แบตเตอรี่และวางใกล้ gateway</p>
      ) : (
        <table className="data-table table-stack">
          <thead><tr><th>Gateway</th><th>สัญญาณ</th><th>ได้ยินล่าสุด</th><th><span className="sr-only">การใช้งาน</span></th></tr></thead>
          <tbody>
            {rows.map((g) => (
              <tr key={g.gatewayId}>
                <td className="break-all" data-label="Gateway">
                  <Link to={gatewayPath(g.gatewayId, canEdit)} className="text-sky-700 hover:underline">{gwLabel(g)}</Link>
                </td>
                <td className="sm:whitespace-nowrap" data-label="สัญญาณ"><SignalLabel rssi={g.rssi} empty="ไม่ทราบ" /></td>
                <td className="sm:whitespace-nowrap" data-label="ได้ยินล่าสุด">
                  <span title={formatDateTime(g.lastSeen)}>{`${formatDateTime(g.lastSeen)} (${formatAgo(g.lastSeen)})`}</span>
                </td>
                <td>{g.used && <StatusBadge tone="ok">gateway หลัก</StatusBadge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function InfoTab({ sensor, rooms, latest, onSaved, onChanged, onDeleted }) {
  const [name, setName] = useState(sensor.name);
  const [roomId, setRoomId] = useState(sensor.room_id != null ? String(sensor.room_id) : '');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const dirty = name.trim() !== sensor.name || roomId !== (sensor.room_id != null ? String(sensor.room_id) : '');

  async function patch(body, msg) {
    setBusy(true);
    setError(null);
    try {
      const d = await apiFetch(`/api/sensors/${sensor.id}`, { method: 'PATCH', body });
      toast(msg);
      onSaved(d.sensor);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function save(e) {
    e.preventDefault();
    if (!name.trim()) return setError('กรุณาตั้งชื่อเซนเซอร์');
    if (!dirty) return toast('ไม่มีการแก้ไขที่ต้องบันทึก');
    const body = { name: name.trim(), roomId: roomId ? Number(roomId) : null };
    if (sensor.state !== 'disabled') body.state = roomId ? 'active' : 'unassigned';
    const moved = roomId !== (sensor.room_id != null ? String(sensor.room_id) : '');
    // a position on the old centre's plan means nothing in the new one
    if (moved) Object.assign(body, { x_m: null, y_m: null });
    patch(body, moved && sensor.x_m != null ? 'บันทึกแล้ว — ตำแหน่งบนผังถูกล้าง ต้องวางบนผังของศูนย์ใหม่อีกครั้ง' : 'บันทึกแล้ว');
  }

  return (
    <div className="space-y-4">
    <form onSubmit={save} className="bg-white rounded-xl shadow p-4 space-y-3">
      {error && <Notice tone="error">{error}</Notice>}
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
        <div><dt className="text-slate-500">MAC</dt><dd className="font-mono">{formatMac(sensor.mac)}</dd></div>
        <div><dt className="text-slate-500">สถานะ</dt><dd><SensorStatus sensor={sensor} latest={latest} /></dd></div>
        <HealthFacts sensor={sensor} latest={latest} />
        <div><dt className="text-slate-500">ตำแหน่งบนผัง</dt><dd>{sensor.x_m != null ? `x ${n2(sensor.x_m)} · y ${n2(sensor.y_m)} m` : 'ยังไม่วาง'}</dd></div>
      </dl>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="ชื่อเซนเซอร์"><input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={64} /></Field>
        <Field label="ศูนย์">
          <select className={inputClass} value={roomId} onChange={(e) => setRoomId(e.target.value)}>
            <option value="">-- ยังไม่ระบุศูนย์ --</option>
            {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {/* same pattern as the centre and rules pages: the button never moves; secondary while nothing changed, primary once edited */}
        <button type="submit" className={dirty ? btnPrimary : btnSecondary} disabled={busy}>บันทึก</button>
        {sensor.room_id != null && <Link to={placeHref(sensor)} className={btnGhost}>{placeLabel(sensor)}</Link>}
        {dirty && <span className="text-sm text-amber-700">มีการแก้ไขที่ยังไม่บันทึก</span>}
      </div>
    </form>
    {/* outside the form so Enter in the delete confirmation never submits the rename form */}
    <SensorSwitchSection sensor={sensor} onChanged={onChanged} />
    <GatewaysHearing sensorId={sensor.id} />
    <SensorDangerZone sensor={sensor} onChanged={onChanged} onDeleted={onDeleted} />
    </div>
  );
}

function RawTab({ sensor, hoursOfCentre }) {
  const sensorId = sensor.id;
  const settings = usePublicSettings();
  const [hours, setHours] = useState('1');
  const [rows, setRows] = useState(null);
  const [truncated, setTruncated] = useState(false);
  const [loadedAt, setLoadedAt] = useState(() => Date.now());
  const [error, setError] = useState(null);
  const load = useCallback(() => {
    setError(null);
    return apiFetch(`/api/sensors/${sensorId}/raw?hours=${hours}`)
      .then((d) => { setRows(d.rows ?? []); setTruncated(!!d.truncated); setLoadedAt(Date.now()); })
      .catch((err) => setError(errorMessage(err)));
  }, [sensorId, hours]);
  useEffect(() => { load(); }, [load]);

  const chart = useMemo(() => (rows ?? []).slice().reverse(), [rows]);
  // Zoom: drag on the chart / sliders. The server only sends the newest 2000 rows, so when that cut data off, zooming asks for
  // exactly the zoomed span (every row in it) instead.
  // When cut off, the 2000 rows only cover the newest part of the period: the zoom range is the whole chosen period, so the older
  // hours can be reached too (and fetched on zoom).
  const full = useMemo(() => {
    const ext = rowsExtent(chart);
    if (!truncated) return ext;
    return [loadedAt - Number(hours) * 3600_000, Math.max(loadedAt, ext?.[1] ?? 0)];
  }, [chart, truncated, loadedAt, hours]);
  const zoom = useChartZoom({ full, resetKey: `${sensorId}|${hours}` });
  const finer = useFinerData({
    domain: zoom.domain,
    base: chart,
    bucketFor: () => (truncated ? 'raw' : null),
    fetchSpan: (a, b) => apiFetch(`/api/sensors/${sensorId}/raw?from=${a}&to=${b}`).then((d) => (d.rows?.length ? d.rows.slice().reverse() : null)),
    depsKey: String(sensorId),
  });
  const incidentMarks = useIncidentMarks({ roomId: sensor.room_id, sensorIds: [sensorId], from: full?.[0], to: full?.[1] });
  return (
    <section className="bg-white rounded-xl shadow p-4 space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">ช่วงเวลา
          <select aria-label="ช่วงเวลา" className="ml-2 rounded-md border border-slate-300 px-2 py-1" value={hours} onChange={(e) => setHours(e.target.value)}>
            <option value="1">1 ชั่วโมง</option><option value="6">6 ชั่วโมง</option><option value="24">24 ชั่วโมง</option>
          </select>
        </label>
        <button type="button" className={btnGhost} onClick={load}>รีเฟรช</button>
      </div>
      <p className="text-xs text-slate-500">ค่าดิบ = ค่าที่เซนเซอร์ส่งมาก่อนบวก offset · ค่าที่ใช้ = ค่าดิบ + offset (ใช้แสดงผลและแจ้งเตือน)</p>
      {error && <Notice tone="error" onRetry={load}>{error}</Notice>}
      {rows === null ? (!error && <LoadingState />) : rows.length === 0 ? (
        <EmptyState title="ยังไม่มีข้อมูลในช่วงนี้">ตรวจว่าเซนเซอร์อยู่ใกล้ gateway และมีแบตเตอรี่</EmptyState>
      ) : (
        <>
          <ZoomableChart
            rows={finer.data}
            lines={[
              { key: 'temp_raw', name: 'ค่าดิบ', stroke: '#94a3b8', connectNulls: false },
              { key: 'temp', name: 'ค่าที่ใช้', stroke: '#0284c7', connectNulls: false },
            ]}
            zoom={zoom}
            band={settings ? { min: settings.temp_min, max: settings.temp_max } : null}
            hours={hoursOfCentre}
            incidents={incidentMarks}
            loadingFiner={finer.loading}
            height={240}
            ariaLabel="กราฟข้อมูลดิบของเซนเซอร์"
          />
          <div className="overflow-x-auto max-h-80">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-slate-500"><th>เวลา</th><th>ค่าดิบ (°C)</th><th>ค่าที่ใช้ (°C)</th><th>ความชื้น (%RH)</th><th>แบตเตอรี่</th><th>สัญญาณ (dBm)</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={`${r.ts}-${i}`} className="border-t">
                    <td>{formatDateTime(r.ts)}</td><td>{n2(r.temp_raw)}</td><td>{n2(r.temp)}</td>
                    <td>{r.humidity ?? '-'}</td><td>{r.battery != null ? `${r.battery}%` : '-'}</td><td>{r.rssi ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">{`${rows.length.toLocaleString('th-TH')} แถว (ล่าสุดอยู่บนสุด)`}</p>
          {truncated && <Notice tone="warning">แสดงเฉพาะ 2,000 แถวล่าสุด — ข้อมูลที่เก่ากว่านั้นในช่วงนี้ไม่ได้แสดง เลือกช่วงเวลาสั้นลงเพื่อดูครบ</Notice>}
        </>
      )}
    </section>
  );
}

function CalibrationTab({ sensor, allSensors, onApplied, canEdit }) {
  const [sessions, setSessions] = useState(null);
  const [showCompare, setShowCompare] = useState(false);
  const loadSessions = useCallback(() => apiFetch(`/api/calibration/sessions?sensorId=${sensor.id}`)
    .then((d) => setSessions(d.sessions ?? [])).catch(() => setSessions([])), [sensor.id]);
  useEffect(() => { loadSessions(); }, [loadSessions]);
  const [hasData, setHasData] = useState(null);
  useEffect(() => {
    apiFetch('/api/readings/latest')
      .then((d) => setHasData((d.sensors ?? []).some((x) => x.sensorId === sensor.id && x.ts != null)))
      .catch(() => setHasData(null));
  }, [sensor.id]);

  const disabled = sensor.state === 'disabled';
  return (
    <div className="space-y-4">
      {canEdit && <Wizard sensors={[sensor]} initialSensorId={sensor.id} onChanged={() => { loadSessions(); onApplied(); }} onProgress={loadSessions}
        hideStart={disabled}
        blockedReason={disabled ? 'เซนเซอร์นี้ปิดใช้ชั่วคราวอยู่ — เปิดใช้ก่อนจึงจะสอบเทียบได้ (ยังคืนค่า offset เป็นข้อมูลดิบได้)' : hasData === false ? 'ยังไม่ได้รับข้อมูลจากเซนเซอร์นี้ — ใส่แบตเตอรี่และวางใกล้ gateway รอให้มีค่าเข้ามาก่อน แล้วค่อยสอบเทียบ' : null} />}
      {!canEdit && (
        <section data-testid="offset-now" className="bg-white rounded-xl shadow p-4">
          {/* read-only: the same "offset ปัจจุบัน" line + plain-Thai meaning the admin sees on the calibration page */}
          <p className="text-sm">{`offset ปัจจุบัน: ${formatOffset(sensor.offset_c)}`}</p>
          <p className="text-xs text-slate-500 mt-1">{offsetExplain(sensor.offset_c)}</p>
        </section>
      )}
      <section className="bg-white rounded-xl shadow p-4">
        <h2 className="font-medium mb-2">ประวัติการสอบเทียบ</h2>
        {sessions === null ? <LoadingState /> : <CalibrationHistory sessions={sessions} />}
      </section>
      <button type="button" className={btnGhost} aria-expanded={showCompare} onClick={() => setShowCompare((v) => !v)}>
        {showCompare ? 'ซ่อนการเปรียบเทียบ' : 'เปรียบเทียบกับเซนเซอร์อื่นที่วางชิดกัน'}
      </button>
      {showCompare && <Compare sensors={allSensors} />}
    </div>
  );
}

export default function SensorDetailPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tab = TABS.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'info';
  const [sensors, setSensors] = useState(null);
  const [rooms, setRooms] = useState([]);
  const [latest, setLatest] = useState({});
  const [error, setError] = useState(null);
  const canEdit = useCanEdit();

  const load = useCallback(() => {
    setError(null);
    return Promise.all([apiFetch('/api/sensors'), apiFetch('/api/rooms'), apiFetch('/api/readings/latest').catch(() => ({ sensors: [] }))])
      .then(([s, r, l]) => {
        setSensors(s.sensors ?? []);
        setRooms(r.rooms ?? []);
        setLatest(Object.fromEntries((l.sensors ?? []).map((x) => [x.sensorId, x])));
      })
      .catch(() => setError('โหลดข้อมูลเซนเซอร์ไม่สำเร็จ'));
  }, []);
  useEffect(() => { load(); }, [load]);

  const sensor = sensors?.find((s) => String(s.id) === id);
  const tabClass = (t) => `px-3 py-1 rounded-t border-b-2 ${tab === t ? 'border-sky-600 font-medium' : 'border-transparent text-slate-500'}`;

  return (
    <div className="space-y-4">
      <Link to="/admin/sensors" className="text-sm text-sky-700 underline">← กลับไปรายการเซนเซอร์</Link>
      {error && <Notice tone="error" onRetry={load}>{error}</Notice>}
      {sensors === null ? (!error && <LoadingState />) : !sensor ? (
        <EmptyState title="ไม่พบเซนเซอร์นี้">อาจถูกลบหรือ id ไม่ถูกต้อง</EmptyState>
      ) : (
        <>
          <PageHeader title={<>{sensorTitle(sensor)}<SimBadge sensor={sensor} className="ml-2 align-middle" /></>} description={headerDescription(sensor, rooms)} />
          <div role="tablist" className="flex gap-2">
            {TABS.map((t) => (
              <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} className={tabClass(t.id)}
                onClick={() => setParams(t.id === 'info' ? {} : { tab: t.id }, { replace: true })}>{t.label}</button>
            ))}
          </div>
          {tab === 'info' && !canEdit && (
            <div className="space-y-4">
              <InfoReadOnly sensor={sensor} rooms={rooms} latest={latest[sensor.id]} />
              <GatewaysHearing sensorId={sensor.id} />
            </div>
          )}
          {tab === 'info' && canEdit && <InfoTab key={`${sensor.id}-${sensor.name}-${sensor.room_id}-${sensor.state}`} sensor={sensor} rooms={rooms} latest={latest[sensor.id]}
            onSaved={(s) => setSensors((all) => all.map((x) => (x.id === s.id ? s : x)))}
            onChanged={load} onDeleted={() => navigate('/admin/sensors')} />}
          {tab === 'raw' && <RawTab sensor={sensor} hoursOfCentre={rooms.find((r) => r.id === sensor.room_id)?.hours} />}
          {tab === 'calibration' && (
            <CalibrationTab sensor={sensor} allSensors={sensors.filter((s) => s.state !== 'disabled')} onApplied={load} canEdit={canEdit} />
          )}
        </>
      )}
    </div>
  );
}
