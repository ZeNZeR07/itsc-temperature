import { useCallback, useEffect, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiFetch } from '../api.js';
import { errorMessage } from '../lib/errors.js';
import { formatDateTime } from '../lib/format.js';

const MIN_POINTS = 5;
const COLORS = ['#0284c7', '#16a34a', '#9333ea', '#ea580c', '#0d9488'];
const fmt2 = (v) => (v == null ? 'ไม่มีข้อมูล' : Number(v).toFixed(2));

function Wizard({ sensors }) {
  const [sensorId, setSensorId] = useState('');
  const [session, setSession] = useState(null);
  const [ref, setRef] = useState('');
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  async function start() {
    setError(null);
    setDone(null);
    try {
      const d = await apiFetch('/api/calibration/sessions', { method: 'POST', body: { sensorId: Number(sensorId) } });
      setSession(d.session);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function addPoint(e) {
    e.preventDefault();
    setError(null);
    try {
      const d = await apiFetch(`/api/calibration/sessions/${session.id}/points`, {
        method: 'POST',
        body: { referenceTemp: Number(ref) },
      });
      setSession(d.session);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function finish(action) {
    setError(null);
    try {
      await apiFetch(`/api/calibration/sessions/${session.id}/${action}`, { method: 'POST' });
      setDone(action === 'apply' ? 'นำค่า offset ไปใช้แล้ว' : 'ยกเลิก Calibration แล้ว');
      setSession(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const n = session?.points?.length ?? 0;
  const result = session?.result;

  return (
    <div className="space-y-4">
      {done && <p role="status" className="rounded bg-green-50 text-green-800 p-2">{done}</p>}
      {error && <p role="alert" className="text-red-600">{error}</p>}

      <section className="bg-white rounded-xl shadow p-4">
        <h2 className="font-medium mb-2">ขั้น 1: เลือกเซนเซอร์</h2>
        <div className="flex gap-2 items-end">
          <label className="text-sm">เลือกเซนเซอร์
            <select value={sensorId} onChange={(e) => setSensorId(e.target.value)} disabled={!!session} className="block rounded border px-2 py-1">
              <option value="">-- เลือก --</option>
              {sensors.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
          <button type="button" onClick={start} disabled={!sensorId || !!session} className="rounded bg-sky-600 text-white px-3 py-1 disabled:opacity-50">
            เริ่ม Calibration
          </button>
        </div>
        <p className="text-xs text-slate-500 mt-1">ไม่จำเป็นต้อง Calibration — เซนเซอร์ใช้งานได้ทันทีด้วย offset = 0</p>
      </section>

      {session && (
        <>
          <section className="bg-white rounded-xl shadow p-4">
            <h2 className="font-medium mb-2">ขั้น 2: บันทึกค่า reference</h2>
            <p className="text-sm text-slate-600 mb-2">
              วางเทอร์โมมิเตอร์อ้างอิงชิดเซนเซอร์ แล้วบันทึกอย่างน้อย {MIN_POINTS} จุด ห่างกันไม่น้อยกว่า 5 นาที
            </p>
            <form onSubmit={addPoint} className="flex items-end gap-2">
              <label className="text-sm">ค่า reference (°C)
                <input type="number" step="0.1" value={ref} onChange={(e) => setRef(e.target.value)} required className="block rounded border px-2 py-1" />
              </label>
              <button type="submit" className="rounded bg-sky-600 text-white px-3 py-1">บันทึกจุด</button>
              <span className="font-medium">{`${n}/${MIN_POINTS}`}</span>
            </form>
            {n > 0 && (
              <table className="w-full text-sm mt-2">
                <thead><tr className="text-left text-slate-500"><th>เวลา</th><th>reference</th><th>เซนเซอร์ (raw)</th></tr></thead>
                <tbody>
                  {session.points.map((p) => (
                    <tr key={p.id} className="border-t">
                      <td>{formatDateTime(p.at)}</td>
                      <td>{fmt2(p.reference_temp)}</td>
                      <td>{fmt2(p.sensor_temp)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="bg-white rounded-xl shadow p-4">
            <h2 className="font-medium mb-2">ขั้น 3: ผลลัพธ์</h2>
            {result ? (
              <ul className="text-sm space-y-1">
                <li>ความคลาดเคลื่อนเฉลี่ย: {fmt2(result.meanError)} °C</li>
                <li>SD: {fmt2(result.sd)}</li>
                <li>offset ที่แนะนำ: {fmt2(result.suggestedOffset)} °C</li>
              </ul>
            ) : (
              <p className="text-slate-500">ยังไม่มีข้อมูล</p>
            )}
          </section>

          <section className="bg-white rounded-xl shadow p-4 flex flex-wrap gap-2">
            <h2 className="font-medium w-full">ขั้น 4: ยืนยัน</h2>
            <button type="button" disabled={n < MIN_POINTS} onClick={() => finish('apply')} className="rounded bg-green-600 text-white px-3 py-1 disabled:opacity-50">
              นำไปใช้
            </button>
            <button type="button" onClick={() => finish('discard')} className="rounded border px-3 py-1">ยกเลิก</button>
            <button type="button" onClick={() => setSession(null)} className="rounded border px-3 py-1">ข้าม (ใช้ offset = 0)</button>
          </section>
        </>
      )}
    </div>
  );
}

const hhmm = (ms) =>
  new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);

function Compare({ sensors }) {
  const [selected, setSelected] = useState([]);
  const [hours, setHours] = useState(2);
  const [series, setSeries] = useState(null);
  const [error, setError] = useState(null);

  const toggle = (id) => setSelected((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  async function load() {
    setError(null);
    const to = Date.now();
    const from = to - hours * 3600 * 1000;
    try {
      const d = await apiFetch(`/api/calibration/compare?sensorIds=${selected.join(',')}&from=${from}&to=${to}`);
      setSeries(d.series ?? []);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const byTs = new Map();
  for (const s of series ?? []) {
    for (const p of s.points) {
      const row = byTs.get(p.ts) ?? { ts: p.ts };
      row[`s${s.sensorId}`] = p.avg;
      byTs.set(p.ts, row);
    }
  }
  const rows = [...byTs.values()].sort((a, b) => a.ts - b.ts);

  return (
    <section className="bg-white rounded-xl shadow p-4 space-y-3">
      <p className="text-sm text-slate-600">เลือกเซนเซอร์ที่วางชิดกันเพื่อเทียบค่า raw (ไม่เกิน 24 ชั่วโมง)</p>
      <div className="flex flex-wrap gap-3">
        {sensors.map((s) => (
          <label key={s.id} className="flex items-center gap-1 text-sm">
            <input type="checkbox" checked={selected.includes(s.id)} onChange={() => toggle(s.id)} />
            {s.name}
          </label>
        ))}
      </div>
      <label className="text-sm">ย้อนหลัง (ชั่วโมง)
        <input type="number" min="1" max="24" value={hours} onChange={(e) => setHours(Math.min(24, Math.max(1, Number(e.target.value) || 1)))} className="ml-2 w-20 rounded border px-2 py-0.5" />
      </label>
      <button type="button" onClick={load} disabled={selected.length === 0} className="rounded bg-sky-600 text-white px-3 py-1 disabled:opacity-50 block">
        แสดงกราฟ
      </button>
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {series && rows.length === 0 && <p className="text-slate-500">ไม่มีข้อมูล</p>}
      {rows.length > 0 && (
        <div style={{ width: '100%', height: 280 }}>
          <ResponsiveContainer>
            <LineChart data={rows}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="ts" tickFormatter={hhmm} />
              <YAxis domain={['auto', 'auto']} unit="°C" />
              <Tooltip labelFormatter={hhmm} />
              <Legend />
              {series.map((s, i) => (
                <Line
                  key={s.sensorId}
                  dataKey={`s${s.sensorId}`}
                  name={sensors.find((x) => x.id === s.sensorId)?.name ?? `เซนเซอร์ ${s.sensorId}`}
                  stroke={COLORS[i % COLORS.length]}
                  dot={false}
                  connectNulls
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

export default function CalibrationPage() {
  const [tab, setTab] = useState('wizard');
  const [sensors, setSensors] = useState([]);

  const load = useCallback(
    () => apiFetch('/api/sensors').then((d) => setSensors((d.sensors ?? []).filter((s) => s.state !== 'disabled'))).catch(() => {}),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);

  const tabClass = (t) => `px-3 py-1 rounded-t border-b-2 ${tab === t ? 'border-sky-600 font-medium' : 'border-transparent text-slate-500'}`;

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">Calibration</h1>
      <div role="tablist" className="flex gap-2">
        <button role="tab" type="button" aria-selected={tab === 'wizard'} className={tabClass('wizard')} onClick={() => setTab('wizard')}>
          Calibration
        </button>
        <button role="tab" type="button" aria-selected={tab === 'compare'} className={tabClass('compare')} onClick={() => setTab('compare')}>
          เปรียบเทียบเซนเซอร์
        </button>
      </div>
      {tab === 'wizard' ? <Wizard sensors={sensors} /> : <Compare sensors={sensors} />}
    </div>
  );
}
