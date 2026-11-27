import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiFetch } from '../api.js';
import { sortSensors } from '../lib/sensorOrder.js';
import { isSimulated } from '../lib/mac.js';
import { errorMessage } from '../lib/errors.js';
import { formatAgo, formatDateTime, formatTime } from '../lib/format.js';
import { usePublicSettings } from '../hooks/usePublicSettings.js';
import ZoomableChart from '../charts/ZoomableChart.jsx';
import { useChartZoom } from '../charts/useChartZoom.js';
import { rowsExtent } from '../charts/zoom.js';
import { offsetExplain, RESET_LABEL, formatOffset, hasOffset, referenceWarning, applyWarnings, formatCountdown, LIVE_AVG_LABEL } from '../lib/calibration.js';
import PageHeader from '../components/PageHeader.jsx';
import SimBadge from '../components/SimBadge.jsx';
import Notice from '../components/Notice.jsx';
import LoadingState from '../components/LoadingState.jsx';
import { useConfirm } from '../components/ConfirmDialog.jsx';

const MIN_POINTS = 5;
const COLORS = ['#0284c7', '#16a34a', '#9333ea', '#ea580c', '#0d9488'];
const fmt2 = (v) => (v == null ? 'ไม่มีข้อมูล' : Number(v).toFixed(2));

const NOW_REFRESH_MS = 10_000;

// What the sensor reads now: mean of its RAW readings over the last 3 minutes (what the next point will store) + its latest raw
// reading, refreshed while a calibration round is open.
function useSensorLive(sensorId, active) {
  const [live, setLive] = useState(null);
  useEffect(() => {
    if (!active || !sensorId) { setLive(null); return undefined; }
    let alive = true;
    const load = () => apiFetch(`/api/calibration/sensors/${sensorId}/live`)
      .then((d) => { if (alive) setLive(d); })
      .catch(() => {});
    load();
    const timer = setInterval(load, NOW_REFRESH_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [sensorId, active]);
  return live;
}

// initialSensorId: fixed sensor (detail page) — no picker. blockedReason: why calibration cannot start yet.
// hideStart: a switched-off sensor can still be reset to raw, but not calibrated — the start button is left out.
// onChanged: the sensor's offset changed (applied / reset) — the parent reloads its sensor list.
// onProgress: a round was started or got a point — the parent refreshes its history list.
export function Wizard({ sensors, initialSensorId, onChanged, onProgress, blockedReason, hideStart }) {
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
  const [openSession, setOpenSession] = useState(null); // the sensor's unfinished (open) round, shown as a box in step 1
  const [nextAt, setNextAt] = useState(0); // when the next point may be saved (epoch ms, browser clock)
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirm, confirmDialog] = useConfirm();
  const chosen = sensors.find((s) => String(s.id) === sensorId);
  const live = useSensorLive(sensorId, !!session);
  const liveTemp = live?.avg ?? live?.latestRaw ?? null;
  const refWarning = referenceWarning(ref, liveTemp);
  const waiting = !!session && nextAt > nowMs;
  const remainingMs = waiting ? nextAt - nowMs : 0;

  // a round can only be continued from the page that shows it: remember where the countdown ends (server says how long is left)
  const adopt = (sess) => {
    const t = Date.now(); // one reading, so "nothing to wait for" is never a millisecond-long countdown
    setSession(sess);
    setNowMs(t);
    setNextAt(t + (sess?.nextPointInMs ?? 0));
  };
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [waiting]);

  // the unfinished round of the chosen sensor (not while its steps 2-4 are open: those ARE that round)
  const loadOpen = useCallback(() => {
    if (!sensorId || session) { setOpenSession(null); return Promise.resolve(); }
    return apiFetch(`/api/calibration/sessions?sensorId=${sensorId}`)
      .then((d) => setOpenSession((d.sessions ?? []).find((x) => x.status === 'open') ?? null))
      .catch(() => setOpenSession(null));
  }, [sensorId, session]);
  useEffect(() => { loadOpen(); }, [loadOpen]);

  async function resume() {
    setError(null);
    setDone(null);
    try {
      const d = await apiFetch(`/api/calibration/sessions/${openSession.id}`);
      adopt(d.session);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function cancelOpen() {
    const ok = await confirm({
      title: 'ยกเลิกรอบนี้?',
      message: `จุดที่บันทึกไว้ ${openSession.point_count} จุดจะถูกทิ้ง และ offset ของเซนเซอร์จะไม่เปลี่ยน`,
      confirmLabel: 'ยกเลิกรอบนี้',
      cancelLabel: 'กลับไปก่อน',
    });
    if (!ok) return;
    setError(null);
    setDone(null);
    try {
      await apiFetch(`/api/calibration/sessions/${openSession.id}/discard`, { method: 'POST' });
      setDone('ยกเลิกการสอบเทียบแล้ว');
      setOpenSession(null);
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err));
      loadOpen();
    }
  }

  async function start() {
    setError(null);
    setDone(null);
    setReused(false);
    try {
      const d = await apiFetch('/api/calibration/sessions', { method: 'POST', body: { sensorId: Number(sensorId) } });
      adopt(d.session);
      setReused(!!d.reused);
      onProgress?.();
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
      adopt(d.session);
      setRef('');
      onProgress?.();
    } catch (err) {
      setError(errorMessage(err));
      const left = err?.body?.secondsLeft;
      if (err?.body?.error === 'too_soon' && left > 0) { const t = Date.now(); setNowMs(t); setNextAt(t + left * 1000); }
    }
  }

  async function finish(action) {
    if (action === 'discard') {
      const ok = await confirm({
        title: 'ยกเลิกรอบนี้?',
        message: `จุดที่บันทึกไว้ ${session?.points?.length ?? 0} จุดจะถูกทิ้ง และ offset ของเซนเซอร์จะไม่เปลี่ยน`,
        confirmLabel: 'ยกเลิกรอบนี้',
        cancelLabel: 'กลับไปทำต่อ',
      });
      if (!ok) return;
    }
    if (action === 'apply') {
      const warnings = applyWarnings(session?.result);
      if (warnings.length) {
        const ok = await confirm({
          title: 'ค่าที่ได้ยังน่าสงสัย — นำไปใช้ต่อหรือไม่?',
          items: warnings,
          confirmLabel: 'นำไปใช้ต่อ',
          cancelLabel: 'กลับไปตรวจ',
          tone: 'info',
        });
        if (!ok) return;
      }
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
      setOpenSession(null); // the reset also closed any open round
      setReused(false);
      setDone('คืนค่าเป็นข้อมูลดิบแล้ว (offset 0) — มีผลกับค่าใหม่เท่านั้น');
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const n = session?.points?.length ?? 0;
  const result = session?.result;
  const warnings = applyWarnings(result);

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
          {/* one round at a time: while one is open (box below / steps 2-4) there is nothing to start */}
          {!hideStart && !openSession && !session && (
            <button type="button" onClick={start} disabled={!sensorId || !!blockedReason}
              title={blockedReason || (!sensorId ? 'เลือกเซนเซอร์ก่อน' : undefined)} className="rounded bg-sky-600 text-white px-3 py-1 disabled:opacity-50">
              เริ่มสอบเทียบ
            </button>
          )}
        </div>
        {openSession && !session && (
          <div data-testid="open-session" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
            <p className="text-sm font-medium text-amber-900">
              {`มีรอบที่ยังไม่เสร็จ — เริ่ม ${formatDateTime(openSession.started_at)} · บันทึกแล้ว ${openSession.point_count ?? 0}/${MIN_POINTS} จุด`}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {!hideStart && !blockedReason && <button type="button" onClick={resume} className="rounded bg-sky-600 px-3 py-1 text-sm text-white hover:bg-sky-700">ทำต่อ</button>}
              <button type="button" onClick={cancelOpen} className="rounded border border-slate-300 bg-white px-3 py-1 text-sm hover:bg-slate-50">ยกเลิกรอบนี้</button>
            </div>
          </div>
        )}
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
              {live?.avg != null ? (
                <>{LIVE_AVG_LABEL} (ค่าดิบ): <span className="font-semibold">{`${Number(live.avg).toFixed(2)} °C`}</span>
                  <span className="text-slate-500">{` · จาก ${live.n} ค่า · ล่าสุด ${formatTime(live.latestTs)} (${formatAgo(live.latestTs)})`}</span></>
              ) : live?.latestRaw != null ? (
                <>{LIVE_AVG_LABEL} (ค่าดิบ): <span className="text-slate-500">ยังไม่มีค่าใน 3 นาทีล่าสุด — ค่าล่าสุด </span>
                  <span className="font-semibold">{`${Number(live.latestRaw).toFixed(2)} °C`}</span><span className="text-slate-500">{` · ${formatTime(live.latestTs)} (${formatAgo(live.latestTs)})`}</span></>
              ) : <span className="text-slate-500">{LIVE_AVG_LABEL} (ค่าดิบ): ยังไม่มีค่าล่าสุด</span>}
            </p>
            <form onSubmit={addPoint} className="flex flex-wrap items-end gap-2">
              <label className="text-sm">อุณหภูมิจากเครื่องวัดอ้างอิง (°C)
                <input type="number" step="0.1" value={ref} onChange={(e) => setRef(e.target.value)} required className="block rounded border px-2 py-1" />
              </label>
              <button type="submit" disabled={waiting} className="rounded bg-sky-600 text-white px-3 py-1 disabled:opacity-60">
                {waiting ? `บันทึกจุดถัดไปได้ในอีก ${formatCountdown(remainingMs)}` : 'บันทึกจุด'}
              </button>
              <span className="font-medium">{`${n}/${MIN_POINTS}`}</span>
            </form>
            <p className="text-xs text-slate-500 mt-1">อ่านค่าจากเทอร์โมมิเตอร์ที่วางข้างเซนเซอร์ แล้วกรอกตามที่เห็น เช่น 24.6</p>
            {refWarning && <div className="mt-2"><Notice tone="warning">{refWarning}</Notice></div>}
            {n > 0 && (
              <table className="w-full text-sm mt-2">
                <thead><tr className="text-left text-slate-500"><th>เวลา</th><th>เครื่องวัดอ้างอิง</th><th>{`เซนเซอร์ (ค่าเฉลี่ย 3 นาที · ค่าดิบ)`}</th></tr></thead>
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
                  {result.spread != null && <li>{`ค่าแกว่งของจุด: ±${(result.spread / 2).toFixed(2)} °C`}</li>}
                  <li className="font-medium">offset ที่แนะนำ: {formatOffset(result.suggestedOffset)}</li>
                </ul>
                {warnings.length > 0 && (
                  <div data-testid="apply-warnings" className="mt-2 space-y-1">
                    {warnings.map((w) => <Notice key={w} tone="warning">{w}</Notice>)}
                  </div>
                )}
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
            <button type="button" onClick={() => finish('discard')} className="rounded border border-red-300 text-red-700 px-3 py-1">ยกเลิกรอบนี้</button>
            <button type="button" onClick={() => setSession(null)} className="rounded border px-3 py-1">ข้าม (ไม่เปลี่ยน offset)</button>
            <ul className="w-full text-xs text-slate-500 list-disc pl-5">
              <li>นำไปใช้ — ตั้ง offset ของเซนเซอร์เป็นค่าที่แนะนำ (ต้องมีอย่างน้อย {MIN_POINTS} จุด) มีผลกับค่าใหม่เท่านั้น</li>
              <li>ยกเลิกรอบนี้ — ทิ้งจุดที่บันทึก ไม่เปลี่ยน offset</li>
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
  // zoom only (the compare endpoint has no finer data); a new set of sensors / hours starts unzoomed
  const zoom = useChartZoom({ full: rowsExtent(rows), resetKey: `${(series ?? []).map((x) => x.sensorId).join(',')}|${(series ?? [])[0]?.points?.[0]?.ts ?? ''}` });
  const settings = usePublicSettings();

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
        <ZoomableChart
          rows={rows}
          lines={series.map((s, i) => ({ key: `s${s.sensorId}`, name: sensors.find((x) => x.id === s.sensorId)?.name ?? `เซนเซอร์ ${s.sensorId}`, stroke: COLORS[i % COLORS.length] }))}
          zoom={zoom}
          band={settings ? { min: settings.temp_min, max: settings.temp_max } : null}
          tightY // comparing sensors: a 0.x °C difference must stay visible, the band must not stretch the axis
          ariaLabel="กราฟเปรียบเทียบเซนเซอร์"
        />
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
