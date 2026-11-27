import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../api.js';
import { sortSensors } from '../lib/sensorOrder.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { usePublicSettings } from '../hooks/usePublicSettings.js';
import { errorMessage } from '../lib/errors.js';
import { downloadFile } from '../lib/download.js';
import { pickRoomId } from '../lib/rooms.js';
import { formatDateTime, formatTemp } from '../lib/format.js';
import { addDaysYmd, dayEndMs, dayStartMs, formatThaiDate, todayYmd } from '../lib/thaiDate.js';
import PageHeader from '../components/PageHeader.jsx';
import SimBadge from '../components/SimBadge.jsx';
import Field from '../components/Field.jsx';
import ThaiDatePicker from '../components/ThaiDatePicker.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import LoadingState from '../components/LoadingState.jsx';
import EmptyState from '../components/EmptyState.jsx';
import Notice from '../components/Notice.jsx';
import ZoomableChart from '../charts/ZoomableChart.jsx';
import { useChartZoom } from '../charts/useChartZoom.js';
import { useFinerData } from '../charts/useFinerData.js';
import { useIncidentMarks } from '../charts/useIncidentMarks.js';
import { fillSeries, hasEdgeGap } from '../charts/mergeSeries.js';
import { finerBucket } from '../charts/zoom.js';

const PAGE_SIZE = 50;
const COLORS = ['#0284c7', '#16a34a', '#9333ea', '#ea580c', '#0d9488'];
const DAY_MS = 24 * 3600 * 1000;
const MAX_PDF_DAYS = 92;
const EDGE_GAP_MS = 10 * 60_000; // raw data starting / ending later than this inside the zoomed span → also ask for 1 minute values
const FROM_AFTER_TO = 'วันที่เริ่มต้องไม่เกินวันที่สิ้นสุด';

const QUICK_RANGES = [
  { label: 'วันนี้', fromDays: 0, toDays: 0 },
  { label: 'เมื่อวาน', fromDays: 1, toDays: 1 },
  { label: '7 วัน', fromDays: 6, toDays: 0 },
  { label: '30 วัน', fromDays: 29, toDays: 0 },
];

export default function HistoryPage() {
  const { user } = useAuth();
  const settings = usePublicSettings();
  const canExport = ['viewer', 'staff', 'admin'].includes(user.role);

  const [rooms, setRooms] = useState([]);
  const [sensors, setSensors] = useState([]);
  const [roomId, setRoomId] = useState('');
  const [selected, setSelected] = useState([]);
  const [fromDate, setFromDate] = useState(() => addDaysYmd(todayYmd(), -1));
  const [toDate, setToDate] = useState(() => todayYmd());
  const [status, setStatus] = useState('all');
  const [values, setValues] = useState('calibrated'); // 'calibrated' (default) | 'raw': what the sensor itself reported, before the offset
  const [series, setSeries] = useState([]);
  const [truncated, setTruncated] = useState(false);
  const [bucket, setBucket] = useState(null); // the bucket the server chose for the loaded range ('raw' | '1m' | '1h')
  const [page, setPage] = useState(0);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState(null);
  const [preparing, setPreparing] = useState(null); // 'csv' | 'pdf' while the file is being made
  const [exportError, setExportError] = useState(null);

  const loadLists = useCallback(() => {
    setListError(null);
    const fail = () => setListError('โหลดรายชื่อศูนย์และเซนเซอร์ไม่สำเร็จ');
    apiFetch('/api/rooms')
      .then((d) => {
        const list = d.rooms ?? [];
        setRooms(list);
        setRoomId((cur) => String(pickRoomId(cur, list) ?? ''));
      })
      .catch(fail);
    apiFetch('/api/sensors')
      .then((d) => setSensors(sortSensors((d.sensors ?? []).filter((s) => s.state !== 'disabled'))))
      .catch(fail);
  }, []);
  useEffect(() => {
    loadLists();
  }, [loadLists]);

  const roomSensors = useMemo(
    () => sensors.filter((s) => !roomId || String(s.room_id) === roomId),
    [sensors, roomId],
  );
  // No explicit selection means "every sensor in the room".
  const sensorIds = selected.length ? selected : roomSensors.map((s) => s.id);
  const from = dayStartMs(fromDate);
  const to = dayEndMs(toDate);
  const idsKey = sensorIds.join(',');
  const dateError = Number.isNaN(from) || Number.isNaN(to) ? 'กรุณาเลือกวันที่ให้ครบ' : from > to ? FROM_AFTER_TO : null;
  const days = dateError ? 0 : Math.round((to - from) / DAY_MS);

  useEffect(() => {
    if (!idsKey || dateError) {
      setSeries([]);
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    setError(null);
    setLoading(true);
    apiFetch(`/api/readings/history?sensorIds=${idsKey}&from=${from}&to=${to}&bucket=auto${values === 'raw' ? '&values=raw' : ''}`)
      .then((d) => {
        if (cancelled) return;
        setSeries(d.series ?? []);
        setBucket(d.bucket ?? null);
        setTruncated(!!d.truncated);
        setPage(0);
      })
      .catch((err) => !cancelled && setError(errorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [idsKey, from, to, dateError, values]);

  // Zoom: drag on the chart / the sliders. The zoom is dropped when the range, centre or sensors change (not for the raw/calibrated
  // switch); while zoomed into a small span the chart asks the server for finer data of just that span.
  const full = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of series) for (const p of s.points) { if (p.ts < lo) lo = p.ts; if (p.ts > hi) hi = p.ts; }
    return hi > lo ? [lo, hi] : null;
  }, [series]);
  const zoom = useChartZoom({ full, resetKey: `${roomId}|${idsKey}|${from}|${to}` });
  // The finer data of one span. Raw rows are only kept 30 days (and a sensor can have gaps), so where the finest level does not
  // reach the edges of the span, 1 minute values and then the coarse chart points fill the rest: never a hole in the line.
  const fetchFinerSeries = async (a, b, bk) => {
    const get = (bucket) => apiFetch(`/api/readings/history?sensorIds=${idsKey}&from=${a}&to=${b}&bucket=${bucket}${values === 'raw' ? '&values=raw' : ''}`);
    const fine = (await get(bk)).series ?? [];
    const layers = [fine];
    // a sensor with no raw row at all in the span (older than 30 days) or one that starts / stops inside it: 1 minute values fill it
    const noRaw = idsKey.split(',').some((id) => !fine.some((s) => String(s.sensorId) === id && s.points?.length));
    if (bk === 'raw' && (noRaw || hasEdgeGap(fine, a, b, EDGE_GAP_MS))) layers.push((await get('1m')).series ?? []);
    const anyFiner = layers.some((l) => l.some((x) => x.points?.length));
    layers.push(series);
    // no finer row at all for the span (older than raw retention, a sensor gap): null = keep the coarse chart, never an empty one
    return anyFiner ? fillSeries(layers, a, b) : null;
  };
  const finer = useFinerData({
    domain: zoom.domain,
    base: series,
    bucketFor: (span) => finerBucket(span, bucket),
    fetchSpan: (a, b, bk) => fetchFinerSeries(a, b, bk),
    depsKey: `${idsKey}|${values}`,
  });
  const chartSeries = finer.data;
  const incidentMarks = useIncidentMarks({ roomId: roomId || null, sensorIds, from, to });
  const hours = useMemo(() => rooms.find((r) => String(r.id) === roomId)?.hours, [rooms, roomId]);

  const names = useMemo(() => Object.fromEntries(sensors.map((s) => [s.id, s.name])), [sensors]);
  const sensorById = useMemo(() => Object.fromEntries(sensors.map((s) => [s.id, s])), [sensors]);

  // Raw mode shows what the sensor reported before the offset; rules/incidents judge the calibrated value, so an in/out label
  // on a raw number would contradict them: the status filter and column only exist for calibrated values.
  const isRaw = values === 'raw';
  const effStatus = isRaw ? 'all' : status;
  const statusOf = (avg) => {
    if (!settings || avg == null || isRaw) return null;
    return avg >= settings.temp_min && avg <= settings.temp_max ? 'in' : 'out';
  };

  const rows = useMemo(() => {
    const all = series.flatMap((s) => s.points.map((p) => ({ ...p, sensorId: s.sensorId, st: statusOf(p.avg) })));
    all.sort((a, b) => b.ts - a.ts);
    return effStatus === 'all' ? all : all.filter((r) => r.st === effStatus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, effStatus, settings, isRaw]);

  // The chart follows the same status filter as the table.
  const chartRows = useMemo(() => {
    const m = new Map();
    for (const s of chartSeries) {
      for (const p of s.points) {
        if (effStatus !== 'all' && statusOf(p.avg) !== effStatus) continue;
        const row = m.get(p.ts) ?? { ts: p.ts };
        row[`s${s.sensorId}`] = p.avg;
        m.set(p.ts, row);
      }
    }
    return [...m.values()].sort((a, b) => a.ts - b.ts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartSeries, effStatus, settings, isRaw]);

  // Minutes older than the raw backfill have no raw value and are left out: when the first raw point is well after the chosen
  // start, say from when raw values really exist (the chart's category axis would otherwise hide the gap).
  const firstRawTs = useMemo(() => {
    if (!isRaw || truncated) return null;
    let min = null;
    for (const s of series) for (const p of s.points) if (min === null || p.ts < min) min = p.ts;
    return min;
  }, [isRaw, truncated, series]);
  const rawStartsLate = firstRawTs !== null && !dateError && firstRawTs - from >= DAY_MS;
  const colLabel = (name) => (isRaw ? `${name} (ค่าดิบ)` : name);

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const shown = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const applyQuickRange = ({ fromDays, toDays }) => {
    const today = todayYmd();
    setFromDate(addDaysYmd(today, -fromDays));
    setToDate(addDaysYmd(today, -toDays));
  };
  const isActiveRange = ({ fromDays, toDays }) => {
    const today = todayYmd();
    return fromDate === addDaysYmd(today, -fromDays) && toDate === addDaysYmd(today, -toDays);
  };
  const toggle = (id) => setSelected((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const csvHref = `/api/reports/readings.csv?${new URLSearchParams({ ...(roomId && { roomId }), sensorIds: idsKey, from, to, bucket: 'auto', ...(values === 'raw' && { values }) })}`;
  const pdfHref = `/api/reports/summary.pdf?${new URLSearchParams({ roomId, from, to })}`;
  const pdfTooLong = days > MAX_PDF_DAYS;
  // the link keeps its href (open in a new tab still works); a normal click fetches the file so the button can say "กำลังเตรียมไฟล์…"
  // and a refusal shows in Thai instead of a raw JSON page
  const exportFile = (kind, href, fallback) => async (e) => {
    e.preventDefault();
    if (preparing) return;
    setPreparing(kind);
    setExportError(null);
    try {
      await downloadFile(href, fallback);
    } catch (err) {
      setExportError(errorMessage(err));
    } finally {
      setPreparing(null);
    }
  };
  const exportLink = (kind, label, href, fallback) => (
    <a
      href={href}
      onClick={exportFile(kind, href, fallback)}
      aria-disabled={preparing ? 'true' : undefined}
      aria-busy={preparing === kind ? 'true' : undefined}
      className={`${exportBtn} ${preparing ? 'opacity-60 cursor-wait' : 'hover:bg-slate-50'}`}
    >
      {preparing === kind ? 'กำลังเตรียมไฟล์…' : label}
    </a>
  );

  const input = 'block rounded-md border border-slate-300 bg-white px-2 py-1.5';
  const exportBtn = 'inline-block min-w-[9rem] rounded-md border border-slate-300 px-3 py-1.5 text-center'; // wide enough for "กำลังเตรียมไฟล์…" so the neighbour does not move
  return (
    <div className="space-y-4">
      <PageHeader title="ประวัติ" description="ดูค่าย้อนหลังตามช่วงวันที่ ศูนย์ และเซนเซอร์" />
      {listError && <Notice tone="error" onRetry={loadLists}>{listError}</Notice>}

      <section className="bg-white rounded-xl shadow p-4 space-y-3">
        <div className="flex flex-wrap items-start gap-3">
          <Field label="วันที่เริ่ม" error={dateError === FROM_AFTER_TO ? dateError : null} >
            <ThaiDatePicker value={fromDate} onChange={setFromDate} />
          </Field>
          <Field label="วันที่สิ้นสุด" error={dateError && dateError !== FROM_AFTER_TO ? dateError : null} >
            <ThaiDatePicker value={toDate} onChange={setToDate} />
          </Field>
          <label className="text-sm font-medium text-slate-700">ศูนย์
            <select value={roomId} onChange={(e) => { setRoomId(e.target.value); setSelected([]); }} className={`mt-1 font-normal ${input}`}>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">สถานะ
            <select value={effStatus} disabled={isRaw} title={isRaw ? 'สถานะดูได้เฉพาะค่าหลังสอบเทียบ' : undefined} onChange={(e) => { setStatus(e.target.value); setPage(0); }} className={`mt-1 font-normal ${input} disabled:opacity-50`}>
              <option value="all">ทั้งหมด</option>
              <option value="in">ในเกณฑ์</option>
              <option value="out">นอกเกณฑ์</option>
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">ค่าที่แสดง
            <select value={values} onChange={(e) => setValues(e.target.value)} className={`mt-1 font-normal ${input}`}>
              <option value="calibrated">ค่าหลังสอบเทียบ (ค่าเริ่มต้น)</option>
              <option value="raw">ค่าดิบจากเซนเซอร์</option>
            </select>
          </label>
          {canExport && (
            <div className="ml-auto flex flex-col items-end gap-1 self-end">
              <div className="flex gap-2">
                {dateError || !idsKey ? (
                  <button type="button" disabled title={dateError ?? 'ไม่มีเซนเซอร์ให้ส่งออก'} className={`${exportBtn} opacity-50`}>ส่งออก CSV</button>
                ) : exportLink('csv', 'ส่งออก CSV', csvHref, 'readings.csv')}
                {roomId && (pdfTooLong || dateError ? (
                  <button type="button" disabled title={dateError ?? `PDF ส่งออกได้ครั้งละไม่เกิน ${MAX_PDF_DAYS} วัน`} className={`${exportBtn} opacity-50`}>ส่งออก PDF</button>
                ) : exportLink('pdf', 'ส่งออก PDF', pdfHref, 'summary.pdf'))}
              </div>
              {pdfTooLong && <p className="text-xs text-amber-700">PDF ส่งออกได้ครั้งละไม่เกิน {MAX_PDF_DAYS} วัน</p>}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-500">ช่วงเร็ว:</span>
          {QUICK_RANGES.map((r) => {
            const active = isActiveRange(r);
            return (
              <button
                key={r.label}
                type="button"
                aria-pressed={active}
                onClick={() => applyQuickRange(r)}
                className={`rounded-md border px-3 py-1 ${active ? 'border-sky-600 bg-sky-50 font-medium text-sky-700' : 'border-slate-300 hover:bg-slate-50'}`}
              >
                {r.label}
              </button>
            );
          })}
        </div>
        {isRaw && (
          <div className="space-y-1 text-sm text-slate-600">
            <p>ค่าดิบจากเซนเซอร์ก่อนปรับค่า (offset) · นาทีที่ไม่มีค่าดิบเก็บไว้จะแสดงเป็นไม่มีข้อมูล · รายงาน PDF ใช้ค่าหลังสอบเทียบเสมอ</p>
            <p>สถานะดูได้เฉพาะค่าหลังสอบเทียบ</p>
            {rawStartsLate && <p className="text-amber-700">{`มีค่าดิบตั้งแต่ ${formatDateTime(firstRawTs)}`}</p>}
          </div>
        )}
        {!dateError && (
          <p className="text-sm text-slate-600">{`ช่วงที่เลือก: ${formatThaiDate(fromDate)} – ${formatThaiDate(toDate)} (${days} วัน)`}</p>
        )}
        <fieldset className="flex flex-wrap gap-3 text-sm">
          <legend className="text-slate-500 mb-1">เซนเซอร์ (ไม่เลือก = ทั้งหมดในศูนย์)</legend>
          <label className="flex items-center gap-1 font-medium">
            <input type="checkbox" checked={selected.length === 0} onChange={() => setSelected([])} />
            ทั้งหมด
          </label>
          {roomSensors.map((s) => (
            <label key={s.id} className="flex items-center gap-1">
              <input type="checkbox" checked={selected.includes(s.id)} onChange={() => toggle(s.id)} />
              {s.name}
              <SimBadge sensor={s} />
            </label>
          ))}
        </fieldset>
      </section>

      {error && <Notice tone="error">{error}</Notice>}
      {exportError && <Notice tone="error">{`ส่งออกไฟล์ไม่สำเร็จ: ${exportError}`}</Notice>}
      {truncated && <Notice tone="warning">ข้อมูลมากเกินไป แสดงเฉพาะช่วงล่าสุด ลองเลือกช่วงวันที่ให้สั้นลง</Notice>}

      {(loading || chartRows.length > 0) && <section className="bg-white rounded-xl shadow p-4">
        {isRaw && !loading && chartRows.length > 0 && (
          <p data-testid="chart-values-label" className="text-xs font-medium text-slate-600 mb-2">ค่าดิบจากเซนเซอร์</p>
        )}
        {effStatus !== 'all' && !loading && chartRows.length > 0 && (
          <p className="text-xs text-slate-500 mb-2">{`กราฟแสดงเฉพาะค่าที่${effStatus === 'in' ? 'ในเกณฑ์' : 'นอกเกณฑ์'}ตามตัวกรองสถานะ`}</p>
        )}
        {loading ? (
          <LoadingState />
        ) : (
          <ZoomableChart
            rows={chartRows}
            lines={series.map((s, i) => ({ key: `s${s.sensorId}`, name: names[s.sensorId] ?? `เซนเซอร์ ${s.sensorId}`, stroke: COLORS[i % COLORS.length], dot: effStatus !== 'all', connectNulls: effStatus === 'all' }))}
            zoom={zoom}
            band={settings ? { min: settings.temp_min, max: settings.temp_max } : null}
            hours={hours}
            incidents={incidentMarks}
            loadingFiner={finer.loading}
            ariaLabel="กราฟอุณหภูมิย้อนหลัง"
          />
        )}
      </section>}

      <section className="bg-white rounded-xl shadow p-4">
        {!loading && rows.length === 0 ? (
          <EmptyState title="ยังไม่มีข้อมูลในช่วงที่เลือก">
            {values === 'raw' ? 'ช่วงนี้ไม่มีค่าดิบเก็บไว้ ลองเลือกช่วงที่ใหม่กว่า หรือเปลี่ยนเป็นค่าหลังสอบเทียบ' : 'ลองเปลี่ยนช่วงวันที่ เซนเซอร์ หรือสถานะ'}
          </EmptyState>
        ) : (<>
        <table className="data-table table-stack">
          <thead>
            <tr><th>เวลา</th><th>เซนเซอร์</th><th>{colLabel('เฉลี่ย')}</th><th>{colLabel('ต่ำสุด')}</th><th>{colLabel('สูงสุด')}</th>{!isRaw && <th>สถานะ</th>}</tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={`${r.sensorId}-${r.ts}`} className={r.st === 'out' ? 'bg-red-50/60' : undefined}>
                <td data-label="เวลา">{formatDateTime(r.ts)}</td>
                <td data-label="เซนเซอร์"><span>{names[r.sensorId] ?? r.sensorId} <SimBadge sensor={sensorById[r.sensorId]} /></span></td>
                <td data-label={colLabel('เฉลี่ย')}>{formatTemp(r.avg)}</td>
                <td data-label={colLabel('ต่ำสุด')}>{formatTemp(r.min)}</td>
                <td data-label={colLabel('สูงสุด')}>{formatTemp(r.max)}</td>
                {!isRaw && (
                  <td data-label="สถานะ">
                    {r.st === 'out' ? (
                      <StatusBadge tone="danger">นอกเกณฑ์</StatusBadge>
                    ) : r.st === 'in' ? (
                      <StatusBadge tone="ok">ในเกณฑ์</StatusBadge>
                    ) : (
                      '-'
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex items-center gap-3 mt-3 text-sm">
          <button type="button" aria-label="หน้าก่อนหน้า" disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="rounded-md border px-3 py-1 disabled:opacity-40">‹</button>
          <span>{`หน้า ${page + 1}/${pages}`}</span>
          <button type="button" aria-label="หน้าถัดไป" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} className="rounded-md border px-3 py-1 disabled:opacity-40">›</button>
          <span className="text-slate-500">{`${rows.length} แถว`}</span>
        </div>
        </>)}
      </section>
    </div>
  );
}
