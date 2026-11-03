import { useEffect, useMemo, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiFetch } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { usePublicSettings } from '../hooks/usePublicSettings.js';
import { errorMessage } from '../lib/errors.js';
import { formatDateTime, formatTemp } from '../lib/format.js';

const PAGE_SIZE = 50;
const COLORS = ['#0284c7', '#16a34a', '#9333ea', '#ea580c', '#0d9488'];
const DAY_MS = 24 * 3600 * 1000;
const MAX_PDF_DAYS = 92;

const bkkDate = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(ms); // YYYY-MM-DD
const startOf = (d) => Date.parse(`${d}T00:00:00+07:00`);
const endOf = (d) => Date.parse(`${d}T23:59:59.999+07:00`);
const hhmm = (ms) =>
  new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);

export default function HistoryPage() {
  const { user } = useAuth();
  const settings = usePublicSettings();
  const canExport = user.role === 'staff' || user.role === 'admin';

  const [rooms, setRooms] = useState([]);
  const [sensors, setSensors] = useState([]);
  const [roomId, setRoomId] = useState('');
  const [selected, setSelected] = useState([]);
  const [fromDate, setFromDate] = useState(() => bkkDate(Date.now() - DAY_MS));
  const [toDate, setToDate] = useState(() => bkkDate(Date.now()));
  const [status, setStatus] = useState('all');
  const [series, setSeries] = useState([]);
  const [truncated, setTruncated] = useState(false);
  const [page, setPage] = useState(0);
  const [error, setError] = useState(null);

  useEffect(() => {
    apiFetch('/api/rooms')
      .then((d) => {
        const list = d.rooms ?? [];
        setRooms(list);
        setRoomId((cur) => cur || (list[0] ? String(list[0].id) : ''));
      })
      .catch(() => {});
    apiFetch('/api/sensors')
      .then((d) => setSensors((d.sensors ?? []).filter((s) => s.state !== 'disabled')))
      .catch(() => {});
  }, []);

  const roomSensors = useMemo(
    () => sensors.filter((s) => !roomId || String(s.room_id) === roomId),
    [sensors, roomId],
  );
  // No explicit selection means "every sensor in the room".
  const sensorIds = selected.length ? selected : roomSensors.map((s) => s.id);
  const from = startOf(fromDate);
  const to = endOf(toDate);
  const idsKey = sensorIds.join(',');

  useEffect(() => {
    if (!idsKey || Number.isNaN(from) || Number.isNaN(to)) {
      setSeries([]);
      return;
    }
    let cancelled = false;
    setError(null);
    apiFetch(`/api/readings/history?sensorIds=${idsKey}&from=${from}&to=${to}&bucket=auto`)
      .then((d) => {
        if (cancelled) return;
        setSeries(d.series ?? []);
        setTruncated(!!d.truncated);
        setPage(0);
      })
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [idsKey, from, to]);

  const names = useMemo(() => Object.fromEntries(sensors.map((s) => [s.id, s.name])), [sensors]);

  const statusOf = (avg) => {
    if (!settings || avg == null) return null;
    return avg >= settings.temp_min && avg <= settings.temp_max ? 'in' : 'out';
  };

  const rows = useMemo(() => {
    const all = series.flatMap((s) => s.points.map((p) => ({ ...p, sensorId: s.sensorId, st: statusOf(p.avg) })));
    all.sort((a, b) => b.ts - a.ts);
    return status === 'all' ? all : all.filter((r) => r.st === status);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, status, settings]);

  const chartRows = useMemo(() => {
    const m = new Map();
    for (const s of series) {
      for (const p of s.points) {
        const row = m.get(p.ts) ?? { ts: p.ts };
        row[`s${s.sensorId}`] = p.avg;
        m.set(p.ts, row);
      }
    }
    return [...m.values()].sort((a, b) => a.ts - b.ts);
  }, [series]);

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const shown = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const toggle = (id) => setSelected((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const csvHref = `/api/reports/readings.csv?${new URLSearchParams({ ...(roomId && { roomId }), sensorIds: idsKey, from, to, bucket: 'auto' })}`;
  const pdfHref = `/api/reports/summary.pdf?${new URLSearchParams({ roomId, from, to })}`;
  const pdfTooLong = (to - from) / DAY_MS > MAX_PDF_DAYS;

  const input = 'rounded border px-2 py-1';
  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">ประวัติ</h1>

      <section className="bg-white rounded-xl shadow p-4 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">วันที่เริ่ม
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className={`block ${input}`} />
          </label>
          <label className="text-sm">วันที่สิ้นสุด
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className={`block ${input}`} />
          </label>
          <label className="text-sm">ห้อง
            <select value={roomId} onChange={(e) => { setRoomId(e.target.value); setSelected([]); }} className={`block ${input}`}>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          </label>
          <label className="text-sm">สถานะ
            <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} className={`block ${input}`}>
              <option value="all">ทั้งหมด</option>
              <option value="in">ในเกณฑ์</option>
              <option value="out">นอกเกณฑ์</option>
            </select>
          </label>
          {canExport && (
            <div className="ml-auto flex gap-2">
              <a href={csvHref} className="rounded border px-3 py-1 hover:bg-slate-50">ส่งออก CSV</a>
              {!pdfTooLong && roomId && (
                <a href={pdfHref} className="rounded border px-3 py-1 hover:bg-slate-50">ส่งออก PDF</a>
              )}
            </div>
          )}
        </div>
        <fieldset className="flex flex-wrap gap-3 text-sm">
          <legend className="text-slate-500">เซนเซอร์ (ไม่เลือก = ทั้งหมดในห้อง)</legend>
          {roomSensors.map((s) => (
            <label key={s.id} className="flex items-center gap-1">
              <input type="checkbox" checked={selected.includes(s.id)} onChange={() => toggle(s.id)} />
              {s.name}
            </label>
          ))}
        </fieldset>
      </section>

      {error && <p role="alert" className="text-red-600">{error}</p>}
      {truncated && <p className="text-amber-700 text-sm">ข้อมูลมากเกินไป แสดงเฉพาะช่วงล่าสุด</p>}

      <section className="bg-white rounded-xl shadow p-4">
        {chartRows.length === 0 ? (
          <p className="text-slate-500">ไม่มีข้อมูล</p>
        ) : (
          <div style={{ width: '100%', height: 280 }}>
            <ResponsiveContainer>
              <LineChart data={chartRows}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="ts" tickFormatter={hhmm} />
                <YAxis domain={['auto', 'auto']} unit="°C" />
                <Tooltip labelFormatter={hhmm} />
                <Legend />
                {settings && <ReferenceLine y={settings.temp_min} stroke="#2563eb" strokeDasharray="4 4" />}
                {settings && <ReferenceLine y={settings.temp_max} stroke="#dc2626" strokeDasharray="4 4" />}
                {series.map((s, i) => (
                  <Line key={s.sensorId} dataKey={`s${s.sensorId}`} name={names[s.sensorId] ?? `เซนเซอร์ ${s.sensorId}`} stroke={COLORS[i % COLORS.length]} dot={false} connectNulls />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      <section className="bg-white rounded-xl shadow p-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-slate-500"><th>เวลา</th><th>เซนเซอร์</th><th>เฉลี่ย</th><th>ต่ำสุด</th><th>สูงสุด</th><th>สถานะ</th></tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={`${r.sensorId}-${r.ts}`} className="border-t">
                <td className="py-1">{formatDateTime(r.ts)}</td>
                <td>{names[r.sensorId] ?? r.sensorId}</td>
                <td>{formatTemp(r.avg)}</td>
                <td>{formatTemp(r.min)}</td>
                <td>{formatTemp(r.max)}</td>
                <td>{r.st === 'out' ? 'นอกเกณฑ์' : r.st === 'in' ? 'ในเกณฑ์' : '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex items-center gap-3 mt-2 text-sm">
          <button type="button" aria-label="หน้าก่อนหน้า" disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="rounded border px-2 py-0.5 disabled:opacity-40">‹</button>
          <span>{`หน้า ${page + 1}/${pages}`}</span>
          <button type="button" aria-label="หน้าถัดไป" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} className="rounded border px-2 py-0.5 disabled:opacity-40">›</button>
        </div>
      </section>
    </div>
  );
}
