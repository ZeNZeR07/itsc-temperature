import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiFetch } from '../api.js';
import { sortSensors } from '../lib/sensorOrder.js';
import { isSimulated } from '../lib/mac.js';
import { errorMessage } from '../lib/errors.js';
import { formatAgo, formatDateTime, formatTemp, formatTime } from '../lib/format.js';
import { offsetExplain, RESET_LABEL, formatOffset, hasOffset, referenceWarning } from '../lib/calibration.js';
import PageHeader from '../components/PageHeader.jsx';
import SimBadge from '../components/SimBadge.jsx';
import Notice from '../components/Notice.jsx';
import LoadingState from '../components/LoadingState.jsx';
import { useConfirm } from '../components/ConfirmDialog.jsx';

const MIN_POINTS = 5;
const COLORS = ['#0284c7', '#16a34a', '#9333ea', '#ea580c', '#0d9488'];
const fmt2 = (v) => (v == null ? 'ไม่มีข้อมูล' : Number(v).toFixed(2));

const NOW_REFRESH_MS = 10_000;

// The sensor's latest RAW reading (what the calibration compares against), refreshed while a calibration round is open.
function useSensorNow(sensorId, active) {
  const [now, setNow] = useState(null);
  useEffect(() => {
    if (!active || !sensorId) { setNow(null); return undefined; }
    let live = true;
    const load = () => apiFetch('/api/readings/latest')
      .then((d) => {
        if (!live) return;
        const x = (d.sensors ?? []).find((v) => String(v.sensorId) === String(sensorId));
        setNow(x?.ts != null && x.tempRaw != null ? { temp: x.tempRaw, ts: x.ts } : null);
      })
      .catch(() => {});
    load();
    const timer = setInterval(load, NOW_REFRESH_MS);
    return () => { live = false; clearInterval(timer); };
  }, [sensorId, active]);
  return now;
}

// initialSensorId: fixed sensor (detail page) — no picker. blockedReason: why calibration cannot start yet.
// hideStart: a switched-off sensor can still be reset to raw, but not calibrated — the start button is left out.
// onChanged: the sensor's offset changed (applied / reset) — the parent reloads its sensor list.
export function Wizard({ sensors, initialSensorId, onChanged, blockedReason, hideStart }) {
  const [params] = useSearchParams();
  // initialSensorId (sensor detail page) or ?sensorId= pre-selects that sensor when it is in the list.
  const [sensorId, setSensorId] = useState(() => {
    const wanted = initialSensorId != null ? String(initialSensorId) : params.get('sensorId');
    return wanted && sensors.some((s) => String(s.id) === wanted) ? wanted : '';
  });
  const [session, setSession] = useState(null);
  const [ref, setRef] = useState('');
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [reused, setReused] = useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const chosen = sensors.find((s) => String(s.id) === sensorId);
  const sensorNow = useSensorNow(sensorId, !!session);
  const refWarning = referenceWarning(ref, sensorNow?.temp);

  async function start() {
    setError(null);
    setDone(null);
    setReused(false);
    try {
      const d = await apiFetch('/api/calibration/sessions', { method: 'POST', body: { sensorId: Number(sensorId) } });
      setSession(d.session);
      setReused(!!d.reused);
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
      setRef('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function finish(action) {
    if (action === 'discard') {
      const ok = await confirm({
        title: 'ยกเลิกรอบสอบเทียบนี้?',
        message: `จุดที่บันทึกไว้ ${session?.points?.length ?? 0} จุดจะถูกทิ้ง และ offset ของเซนเซอร์จะไม่เปลี่ยน`,
        confirmLabel: 'ทิ้งรอบนี้',
        cancelLabel: 'กลับไปทำต่อ',
      });
      if (!ok) return;
    }
    setError(null);
    try {
      await apiFetch(`/api/calibration/sessions/${session.id}/${action}`, { method: 'POST' });
      setDone(action === 'apply' ? 'นำค่า offset ไปใช้แล้ว' : 'ยกเลิกการสอบเทียบแล้ว');
      setSession(null);
      if (action === 'apply') onChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function reset() {
    const ok = await confirm({
      title: 'คืนค่าเป็นข้อมูลดิบ?',
      message: `${chosen.name} ใช้ offset ${formatOffset(chosen.offset_c)} อยู่ — จะเปลี่ยนเป็น 0 (ใช้ค่าที่เซนเซอร์อ่านได้โดยตรง) มีผลกับค่าใหม่เท่านั้น ค่าที่บันทึกไว้แล้วจะไม่ถูกคำนวณใหม่${session ? ' · รอบสอบเทียบที่เปิดค้างอยู่จะถูกยกเลิกด้วย' : ''}`,
      confirmLabel: 'คืนค่าเป็นข้อมูลดิบ',
      cancelLabel: session ? 'กลับไปทำต่อ' : 'ยกเลิก',
    });
    if (!ok) return;
    setError(null);
    setDone(null);
    try {
      await apiFetch(`/api/calibration/sensors/${chosen.id}/reset`, { method: 'POST', body: {} });
      setSession(null);
      setReused(false);
      setDone('คืนค่าเป็นข้อมูลดิบแล้ว (offset 0) — มีผลกับค่าใหม่เท่านั้น');
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const n = session?.points?.length ?? 0;
  const result = session?.result;

  return (
    <div className="space-y-4">
      {done && <Notice tone="success"><span role="status">{done}</span></Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {reused && session && <Notice tone="info"><span role="status">{`มีรอบสอบเทียบที่เปิดค้างอยู่ของเซนเซอร์นี้ — กลับมาทำต่อจากเดิม (${n} จุด)`}</span></Notice>}
      {confirmDialog}

      <section className="bg-white rounded-xl shadow p-4">
        <h2 className="font-medium mb-2">{hideStart ? 'offset ของเซนเซอร์' : initialSensorId != null ? 'ขั้น 1: เริ่มสอบเทียบ' : 'ขั้น 1: เลือกเซนเซอร์'}</h2>
        {blockedReason && <Notice tone="warning">{blockedReason}</Notice>}
        <div className="flex gap-2 items-end">
          {initialSensorId != null ? (
            <p className="text-sm">{`เซนเซอร์: ${chosen?.name ?? '-'}`}</p>
          ) : (
            <label className="text-sm">เลือกเซนเซอร์
              <select value={sensorId} onChange={(e) => setSensorId(e.target.value)} disabled={!!session} className="block rounded border px-2 py-1">
                <option value="">-- เลือก --</option>
                {sensors.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}{isSimulated(s) ? ' (จำลอง)' : ''}</option>
                ))}
              </select>
            </label>
          )}
          {!hideStart && (
            <button type="button" onClick={start} disabled={!sensorId || !!session || !!blockedReason}
              title={blockedReason || (!sensorId ? 'เลือกเซนเซอร์ก่อน' : session ? 'กำลังสอบเทียบอยู่' : undefined)} className="rounded bg-sky-600 text-white px-3 py-1 disabled:opacity-50">
              เริ่มสอบเทียบ
            </button>
          )}
        </div>
        {chosen && (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-sm">{`offset ปัจจุบัน: ${formatOffset(chosen.offset_c)}`}</p>
            {hasOffset(chosen) && (
              <button type="button" onClick={reset} className="rounded border border-slate-300 bg-white px-2 py-0.5 text-sm hover:bg-slate-50">
                {RESET_LABEL}
              </button>
            )}
          </div>
        )}
        {!hideStart && (
          <p className="text-xs text-slate-500 mt-1">
            ไม่จำเป็นต้องสอบเทียบ — เซนเซอร์ใช้งานได้ทันทีด้วย offset = 0
          </p>
        )}
      </section>

      {session && (
        <>
          <section className="bg-white rounded-xl shadow p-4">
            <h2 className="font-medium mb-2">ขั้น 2: บันทึกค่าจากเครื่องวัดอ้างอิง</h2>
            <p className="text-sm text-slate-600 mb-2">
              วางเทอร์โมมิเตอร์อ้างอิงชิดเซนเซอร์ แล้วบันทึกอย่างน้อย {MIN_POINTS} จุด ห่างกันไม่น้อยกว่า 5 นาที
            </p>
            <p data-testid="sensor-now" className="mb-3 rounded bg-slate-50 px-3 py-2 text-sm">
              {sensorNow ? (
                <>เซนเซอร์อ่านได้ตอนนี้ (ค่าดิบ): <span className="font-semibold">{`${Number(sensorNow.temp).toFixed(2)} °C`}</span>
                  <span className="text-slate-500">{` · ${formatTime(sensorNow.ts)} (${formatAgo(sensorNow.ts)})`}</span></>
              ) : <span className="text-slate-500">เซนเซอร์อ่านได้ตอนนี้ (ค่าดิบ): ยังไม่มีค่าล่าสุด</span>}
            </p>
            <form onSubmit={addPoint} className="flex flex-wrap items-end gap-2">
              <label className="text-sm">อุณหภูมิจากเครื่องวัดอ้างอิง (°C)
                <input type="number" step="0.1" value={ref} onChange={(e) => setRef(e.target.value)} required className="block rounded border px-2 py-1" />
              </label>
              <button type="submit" className="rounded bg-sky-600 text-white px-3 py-1">บันทึกจุด</button>
              <span className="font-medium">{`${n}/${MIN_POINTS}`}</span>
            </form>
            <p className="text-xs text-slate-500 mt-1">อ่านค่าจากเทอร์โมมิเตอร์ที่วางข้างเซนเซอร์ แล้วกรอกตามที่เห็น เช่น 24.6</p>
            {refWarning && <div className="mt-2"><Notice tone="warning">{refWarning}</Notice></div>}
            {n > 0 && (
              <table className="w-full text-sm mt-2">
                <thead><tr className="text-left text-slate-500"><th>เวลา</th><th>เครื่องวัดอ้างอิง</th><th>เซนเซอร์ (raw = ค่าดิบก่อนปรับ)</th></tr></thead>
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
              <>
                <ul className="text-sm space-y-1">
                  <li>ความคลาดเคลื่อนเฉลี่ย: {fmt2(result.meanError)} °C</li>
                  <li>SD: {fmt2(result.sd)}</li>
                  <li className="font-medium">offset ที่แนะนำ: {formatOffset(result.suggestedOffset)}</li>
                </ul>
                <p data-testid="offset-preview" className="mt-2 rounded bg-sky-50 px-3 py-2 text-sm text-sky-900">
                  {`ถ้ากด “นำไปใช้” offset ของเซนเซอร์จะเปลี่ยนจาก ${formatOffset(chosen?.offset_c)} เป็น ${formatOffset(result.suggestedOffset)}${n < MIN_POINTS ? ` (ต้องครบ ${MIN_POINTS} จุดก่อน)` : ''} · ${offsetExplain(result.suggestedOffset)}`}
                </p>
                <p className="text-xs text-slate-500 mt-2">
                  ความคลาดเคลื่อน = ค่าเซนเซอร์ − ค่าจากเครื่องวัดอ้างอิง · SD (ส่วนเบี่ยงเบนมาตรฐาน) ยิ่งน้อยยิ่งคงที่ ถ้าเกิน 0.3 °C ควรตรวจการวางเทอร์โมมิเตอร์ · offset ที่แนะนำ = −ความคลาดเคลื่อนเฉลี่ย
                </p>
              </>
            ) : (
              <p className="text-slate-500">ยังไม่มีข้อมูล</p>
            )}
          </section>

          <section className="bg-white rounded-xl shadow p-4 flex flex-wrap gap-2">
            <h2 className="font-medium w-full">ขั้น 4: ยืนยัน</h2>
            <button type="button" disabled={n < MIN_POINTS} title={n < MIN_POINTS ? `ต้องมีอย่างน้อย ${MIN_POINTS} จุด (ตอนนี้ ${n})` : undefined} onClick={() => finish('apply')} className="rounded bg-green-600 text-white px-3 py-1 disabled:opacity-50">
              นำไปใช้
            </button>
            <button type="button" onClick={() => finish('discard')} className="rounded border border-red-300 text-red-700 px-3 py-1">ยกเลิกรอบสอบเทียบ</button>
            <button type="button" onClick={() => setSession(null)} className="rounded border px-3 py-1">ข้าม (ไม่เปลี่ยน offset)</button>
            <ul className="w-full text-xs text-slate-500 list-disc pl-5">
              <li>นำไปใช้ — ตั้ง offset ของเซนเซอร์เป็นค่าที่แนะนำ (ต้องมีอย่างน้อย {MIN_POINTS} จุด) มีผลกับค่าใหม่เท่านั้น</li>
              <li>ยกเลิกรอบสอบเทียบ — ทิ้งจุดที่บันทึก ไม่เปลี่ยน offset</li>
              <li>ข้าม — ปิดหน้าตัวช่วยนี้ไปก่อน ไม่เปลี่ยน offset</li>
            </ul>
          </section>
        </>
      )}
    </div>
  );
}


export function Compare({ sensors }) {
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
            <SimBadge sensor={s} />
          </label>
        ))}
      </div>
      <label className="text-sm">ย้อนหลัง (ชั่วโมง)
        <input type="number" min="1" max="24" value={hours} onChange={(e) => setHours(Math.min(24, Math.max(1, Number(e.target.value) || 1)))} className="ml-2 w-20 rounded border px-2 py-0.5" />
      </label>
      <button type="button" onClick={load} disabled={selected.length === 0} title={selected.length === 0 ? 'เลือกเซนเซอร์อย่างน้อย 1 ตัวก่อน' : undefined} className="rounded bg-sky-600 text-white px-3 py-1 disabled:opacity-50 block">
        แสดงกราฟ
      </button>
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {series && rows.length === 0 && <p className="text-slate-500">ยังไม่มีข้อมูลในช่วงนี้</p>}
      {rows.length > 0 && (
        <div style={{ width: '100%', height: 280 }}>
          <ResponsiveContainer>
            <LineChart data={rows}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="ts" tickFormatter={formatTime} minTickGap={24} />
              <YAxis domain={['auto', 'auto']} unit="°C" width={56} />
              <Tooltip labelFormatter={formatTime} formatter={(v) => formatTemp(v)} />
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
  const [sensors, setSensors] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    setError(null);
    return apiFetch('/api/sensors')
      .then((d) => setSensors(sortSensors((d.sensors ?? []).filter((s) => s.state !== 'disabled'))))
      .catch(() => setError('โหลดรายชื่อเซนเซอร์ไม่สำเร็จ'));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const tabClass = (t) => `px-3 py-1 rounded-t border-b-2 ${tab === t ? 'border-sky-600 font-medium' : 'border-transparent text-slate-500'}`;

  return (
    <div className="space-y-4">
      <PageHeader
        title="สอบเทียบเซนเซอร์"
        description="เทียบค่าเซนเซอร์กับเทอร์โมมิเตอร์อ้างอิงเพื่อหาค่า offset หรือเปรียบเทียบเซนเซอร์ที่วางชิดกัน"
      />
      {error && <Notice tone="error" onRetry={load}>{error}</Notice>}
      <div role="tablist" className="flex gap-2">
        <button role="tab" type="button" aria-selected={tab === 'wizard'} className={tabClass('wizard')} onClick={() => setTab('wizard')}>
          สอบเทียบ
        </button>
        <button role="tab" type="button" aria-selected={tab === 'compare'} className={tabClass('compare')} onClick={() => setTab('compare')}>
          เปรียบเทียบเซนเซอร์
        </button>
      </div>
      {sensors === null ? (
        !error && <LoadingState />
      ) : tab === 'wizard' ? (
        <Wizard sensors={sensors} onChanged={load} />
      ) : (
        <Compare sensors={sensors} />
      )}
    </div>
  );
}
