import { useCallback, useEffect, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Link, useParams } from 'react-router-dom';
import { apiFetch } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { useSocket } from '../hooks/useSocket.js';
import { usePublicSettings } from '../hooks/usePublicSettings.js';
import { errorMessage } from '../lib/errors.js';
import { roomLabel } from '../lib/rooms.js';
import { ESTIMATE_NOT_ENOUGH, ESTIMATE_NOTE, formatAgo, formatDateTime, formatDayTime, formatEstimate, formatTemp, formatTime } from '../lib/format.js';
import { TELEGRAM_NOT_SENT, TELEGRAM_SENT, checkHintOf, eventLabel, flapCount, formatTriggerValue, gatewayImpactFact, lastReopenedAt, offlineFactOf, isAcIncident, isOfflineIncident, nextStep, overRangeLine, recoveredValue, stateLabel, stateTone, stillAbnormalMessage, technicianChannel, typeTitle } from '../lib/incidents.js';
import TargetLink from '../components/TargetLink.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import LoadingState from '../components/LoadingState.jsx';
import Notice from '../components/Notice.jsx';
import { toast } from '../components/Toast.jsx';
import { useConfirm } from '../components/ConfirmDialog.jsx';
import { tempWithRange } from '../../../shared/incidentText.js';

const HOUR = 3600 * 1000;
const REFRESH_MS = 60 * 1000;
const AC_COLORS = ['#ea580c', '#9333ea', '#be123c', '#a16207'];
const SENSOR_COLORS = ['#0284c7', '#0d9488', '#4f46e5'];

// Vertical markers: opened / แจ้งช่าง / ซ่อมแล้ว (or auto-recovered) so staff can see whether it cooled after the repair.
const MARKER_ACTIONS = {
  technician_requested: { label: 'แจ้งช่าง', stroke: '#d97706' },
  resolved: { label: 'ซ่อมแล้ว', stroke: '#16a34a' },
  auto_resolved: { label: 'กลับสู่ปกติ', stroke: '#16a34a' },
};

// The AC graph applies to AC incidents whose target is an AC (or AC zone) — one condition for the heading and the chart.
const hasAcGraph = (incident) => isAcIncident(incident.type) && (incident.target_kind === 'ac' || incident.target_kind === 'ac_zone');
const isActive = (incident) => incident.state === 'open' || incident.state === 'technician_requested';

function incidentMarkers(incident) {
  const markers = [{ key: 'opened', at: incident.opened_at, label: 'เปิดเหตุการณ์', stroke: '#64748b' }];
  const seen = new Set();
  for (const e of incident.events ?? []) {
    const m = MARKER_ACTIONS[e.action];
    if (!m || seen.has(e.action)) continue;
    seen.add(e.action);
    markers.push({ key: e.action, at: e.at, ...m });
  }
  return markers;
}

// AC units have no sensor: the lines are IDW estimates (shown with "~", never a % confidence) plus the nearby sensors.
function AcIncidentChart({ incident }) {
  const settings = usePublicSettings();
  const [graph, setGraph] = useState(null);
  const stamp = `${incident.state}:${incident.closed_at ?? ''}:${incident.events?.length ?? 0}`;
  const active = isActive(incident);

  useEffect(() => {
    let live = true;
    const fetchGraph = () =>
      apiFetch(`/api/incidents/${incident.id}/ac-graph`)
        .then((d) => live && setGraph({ ...d, acs: d?.acs ?? [], sensors: d?.sensors ?? [] }))
        .catch(() => live && setGraph((g) => g ?? { acs: [], sensors: [] }));
    fetchGraph();
    // While the incident is still active the window ends at "now", so keep it moving.
    const timer = active ? setInterval(fetchGraph, REFRESH_MS) : null;
    return () => { live = false; if (timer !== null) clearInterval(timer); };
  }, [incident.id, stamp, active]);

  const markers = incidentMarkers(incident);
  if (graph === null) return <LoadingState />;
  const acs = graph.acs.filter((a) => a.points.length);
  if (acs.length === 0) return <p className="text-slate-500">ยังไม่มีข้อมูลค่าประมาณของแอร์ในช่วงนี้</p>;
  // Points the server marked `enough: false` have no value: the line breaks there and the UI says "~ ข้อมูลไม่พอ".
  const estOf = (p) => (p.enough === false || p.est === null || p.est === undefined ? null : p.est);
  const anyEnough = acs.some((a) => a.points.some((p) => estOf(p) !== null));
  if (!anyEnough) return <p className="text-slate-500" data-testid="ac-graph-not-enough">{ESTIMATE_NOT_ENOUGH}</p>;
  const hasGaps = acs.some((a) => a.points.some((p) => estOf(p) === null));

  const lines = [
    ...acs.map((a, i) => ({ key: `ac${a.acId}`, name: `~แอร์ ${a.code} (ค่าประมาณ)`, stroke: AC_COLORS[i % AC_COLORS.length], width: 2.5, dash: undefined, points: a.points, field: 'est' })),
    ...graph.sensors.map((s, i) => ({ key: `s${s.sensorId}`, name: `เซนเซอร์ ${s.name ?? s.sensorId}`, stroke: SENSOR_COLORS[i % SENSOR_COLORS.length], width: 1.5, dash: '4 3', points: s.points, field: 'avg' })),
  ];
  const rows = new Map();
  for (const l of lines) {
    for (const p of l.points) rows.set(p.ts, { ...rows.get(p.ts), ts: p.ts, [l.key]: l.field === 'est' ? estOf(p) : p[l.field] });
  }
  const data = [...rows.values()].sort((a, b) => a.ts - b.ts);
  const spansDays = graph.to - graph.from > 24 * HOUR;

  return (
    <div data-testid="ac-graph" className="space-y-2">
      <p className="text-xs text-slate-500">~ ค่าประมาณจากเซนเซอร์ใกล้เคียง (แอร์ไม่มีเซนเซอร์ของตัวเอง) — เส้นประคือเซนเซอร์ที่วัดจริง</p>
      <div style={{ width: '100%', height: 260 }}>
        <ResponsiveContainer>
          <LineChart data={data}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="ts" type="number" scale="time" domain={[graph.from, graph.to]} tickFormatter={spansDays ? formatDayTime : formatTime} minTickGap={24} />
            <YAxis domain={['auto', 'auto']} unit="°C" width={56} />
            <Tooltip filterNull={false} labelFormatter={spansDays ? formatDayTime : formatTime} formatter={(v, name) => [name.startsWith('~') ? (v === null || v === undefined ? ESTIMATE_NOT_ENOUGH : formatEstimate(v)) : formatTemp(v), name]} />
            {settings && <ReferenceLine y={settings.temp_min} stroke="#2563eb" strokeDasharray="4 4" ifOverflow="extendDomain" />}
            {settings && <ReferenceLine y={settings.temp_max} stroke="#dc2626" strokeDasharray="4 4" ifOverflow="extendDomain" />}
            {markers.map((m) => (
              <ReferenceLine key={m.key} x={m.at} stroke={m.stroke} strokeWidth={2} label={{ value: m.label, position: 'insideTopLeft', fontSize: 11 }} />
            ))}
            {lines.map((l) => (
              <Line key={l.key} dataKey={l.key} name={l.name} stroke={l.stroke} strokeWidth={l.width} strokeDasharray={l.dash} dot={false} connectNulls={l.field === 'avg'} isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      {hasGaps && <p className="text-xs text-slate-500" data-testid="ac-graph-gaps">ช่วงที่เส้นค่าประมาณขาดหาย = {ESTIMATE_NOT_ENOUGH}</p>}
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="คำอธิบายเส้นกราฟ">
        {lines.map((l) => (
          <li key={l.key} className="flex items-center gap-1">
            <span aria-hidden="true" className="inline-block w-4 border-t-2" style={{ borderColor: l.stroke, borderTopStyle: l.dash ? 'dashed' : 'solid' }} />
            {l.name}
          </li>
        ))}
      </ul>
      <ul data-testid="ac-graph-markers" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-700">
        {markers.map((m) => (
          <li key={m.key} className="flex items-center gap-1">
            <span aria-hidden="true" className="inline-block h-3 border-l-2" style={{ borderColor: m.stroke }} />
            {m.label} {spansDays ? formatDayTime(m.at) : formatTime(m.at)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function AroundChart({ incident }) {
  const settings = usePublicSettings();
  const [points, setPoints] = useState(null);
  const isSensor = incident.target_kind === 'sensor';

  useEffect(() => {
    if (!isSensor) return;
    const from = incident.opened_at - HOUR;
    const to = incident.opened_at + HOUR;
    apiFetch(`/api/readings/history?sensorIds=${incident.target_id}&from=${from}&to=${to}&bucket=raw`)
      .then((d) => setPoints(d.series?.[0]?.points ?? []))
      .catch(() => setPoints([]));
  }, [isSensor, incident.target_id, incident.opened_at]);

  const title = hasAcGraph(incident) ? 'กราฟอุณหภูมิแอร์ (ค่าประมาณ) ตั้งแต่ 2 ชั่วโมงก่อนเปิดเหตุการณ์' : 'กราฟ 2 ชั่วโมงรอบเวลาเปิดเหตุการณ์';
  const card = (body) => (
    <section className="bg-white rounded-xl shadow p-4">
      <h2 className="font-medium mb-2">{title}</h2>
      {body}
    </section>
  );
  if (hasAcGraph(incident)) return card(<AcIncidentChart incident={incident} />);
  if (!isSensor) return card(<p className="text-slate-500">ยังไม่มีกราฟสำหรับเป้าหมายประเภทนี้</p>);
  if (points === null) return card(<LoadingState />);
  // a never-reported sensor with nothing in the window: no empty chart card (once it has reported, the window may hold data and the chart shows)
  if (points.length === 0 && incident.detail?.neverReported === true) return null;
  if (points.length === 0) return card(<p className="text-slate-500">ยังไม่มีข้อมูลอุณหภูมิในช่วงนี้</p>);
  return card(
    <div style={{ width: '100%', height: 240 }}>
      <ResponsiveContainer>
        <LineChart data={points}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="ts" tickFormatter={formatTime} minTickGap={24} />
          <YAxis domain={['auto', 'auto']} unit="°C" width={56} />
          <Tooltip labelFormatter={formatTime} formatter={(v) => formatTemp(v)} />
          {settings && <ReferenceLine y={settings.temp_min} stroke="#2563eb" strokeDasharray="4 4" ifOverflow="extendDomain" />}
          {settings && <ReferenceLine y={settings.temp_max} stroke="#dc2626" strokeDasharray="4 4" ifOverflow="extendDomain" />}
          <ReferenceLine x={incident.opened_at} stroke="#64748b" label={{ value: 'เปิดเหตุการณ์', position: 'insideTop', fontSize: 11 }} />
          <Line dataKey="avg" name="อุณหภูมิ" stroke="#0284c7" dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>,
  );
}

// Why the technician message cannot go out: the one real reason (from /api/incidents/notify-channel)
const NOT_SENT_REASON = {
  rule_none: 'กฎของเหตุการณ์นี้ตั้งเป็น “ไม่ส่ง Telegram”',
  no_token: 'ยังไม่ได้ตั้งค่าบอท Telegram',
  no_chat: 'ยังไม่ได้ใส่ Chat ID ของกลุ่ม Telegram',
};

const DONE_MESSAGE = {
  'request-technician': 'บันทึกการแจ้งช่างแล้ว',
  resolve: 'ปิดเหตุการณ์แล้ว (ซ่อมแล้ว)',
  notes: 'เพิ่มหมายเหตุแล้ว',
};

export default function IncidentDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const canAct = user.role === 'staff' || user.role === 'admin';
  const [incident, setIncident] = useState(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [telegram, setTelegram] = useState(null); // can แจ้งช่าง reach the technician by Telegram? { ok, reason } (null = unknown / not asked)
  const [confirm, confirmDialog] = useConfirm();
  const settings = usePublicSettings(); // the limits shown next to the temperature

  const load = useCallback(
    () =>
      apiFetch(`/api/incidents/${id}`)
        .then((d) => setIncident(d.incident))
        .catch((err) => setError(err?.status === 404 ? 'ไม่พบเหตุการณ์' : errorMessage(err))),
    [id],
  );
  useEffect(() => {
    load();
  }, [load]);
  useSocket('incident:changed', (e) => {
    if (String(e.id) === String(id)) load();
  });
  // staff/admin only (the endpoint is closed to viewers): is Telegram set up? Asked once, so the warning can come BEFORE the button
  useEffect(() => {
    if (!canAct) return undefined;
    let live = true;
    apiFetch(`/api/incidents/notify-channel?id=${id}`)
      .then((d) => live && setTelegram({ ok: Boolean(d?.telegram), reason: d?.reason ?? null }))
      .catch(() => {});
    return () => { live = false; };
  }, [canAct, id]);

  async function act(path, body) {
    setError(null);
    setBusy(true);
    try {
      const r = await apiFetch(`/api/incidents/${id}/${path}`, { method: 'POST', body });
      setNote('');
      await load();
      // how it was sent is saved on the timeline event and shown in the "ต้องทำอะไรต่อ" box (too important for a 4-second toast)
      if (path === 'request-technician') setTelegram({ ok: r?.notified?.telegram === true, reason: null });
      toast(DONE_MESSAGE[path]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  // "ซ่อมแล้ว" while the target is still abnormal / offline would just open the same incident again: ask first (P9).
  // The answer is read again right now: the sensor may have come back since this page was opened.
  async function repaired(body) {
    let current = incident;
    try {
      current = (await apiFetch(`/api/incidents/${id}`)).incident ?? incident;
      setIncident(current);
    } catch {
      // keep what is on screen
    }
    if (current?.stillAbnormal) {
      const ok = await confirm({ title: 'ปิดเหตุการณ์ทั้งที่ยังผิดปกติ?', message: stillAbnormalMessage(current), confirmLabel: 'ปิดเหตุการณ์ไว้ก่อน', tone: 'info' });
      if (!ok) return;
    }
    act('resolve', body);
  }

  const back = (
    <Link to="/incidents" className="text-sm text-sky-700 underline">
      ← กลับไปรายการเหตุการณ์
    </Link>
  );

  if (!incident) {
    return (
      <div className="space-y-4">
        {back}
        {error ? <Notice tone="error">{error}</Notice> : <LoadingState />}
      </div>
    );
  }

  const noteBody = note.trim() ? { note: note.trim() } : {};
  const canRequest = incident.state === 'open';
  const canResolve = incident.state === 'open' || incident.state === 'technician_requested';
  const stillActive = canResolve;
  const channel = incident.state === 'technician_requested' ? technicianChannel(incident) : null;
  const recovered = recoveredValue(incident);
  const overLine = overRangeLine(incident);
  const offlineFact = offlineFactOf(incident);
  const impact = gatewayImpactFact(incident);
  const checkHint = checkHintOf(incident);

  return (
    <div className="space-y-4">
      {back}
      <PageHeader title={typeTitle(incident.type, incident.detail)} description={`เหตุการณ์ #${incident.id} · เปิดเมื่อ ${formatAgo(incident.opened_at)}`} />
      {error && <Notice tone="error">{error}</Notice>}

      <section
        data-testid="next-step"
        className={`rounded-lg border-l-4 px-4 py-3 text-sm ${stillActive ? 'border-amber-500 bg-amber-50 text-amber-950' : 'border-green-600 bg-green-50 text-green-900'}`}
      >
        <p className="font-semibold">{stillActive ? 'ต้องทำอะไรต่อ' : 'สถานะ'}</p>
        <p>{nextStep(incident.state, user.role)}</p>
        {channel && (
          <p data-testid="notify-result" className="mt-1 font-semibold">
            {channel === 'telegram' ? TELEGRAM_SENT : TELEGRAM_NOT_SENT}
          </p>
        )}
      </section>

      <section className="bg-white rounded-xl shadow p-4 grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
        <div><p className="text-slate-500">สถานะ</p><StatusBadge data-testid="state" tone={stateTone(incident.state)}>{stateLabel(incident.state)}</StatusBadge></div>
        <div>
          <p className="text-slate-500">เป้าหมาย</p>
          <p className="font-medium"><TargetLink incident={incident} /></p>
          {incident.target_kind === 'gateway' && incident.target?.topic && incident.target.topic !== incident.target.name && (
            <p className="text-xs text-slate-500">({incident.target.topic})</p>
          )}
        </div>
        {/* a gateway belongs to no centre: no empty "ศูนย์" box */}
        {incident.target_kind !== 'gateway' && <div><p className="text-slate-500">ศูนย์</p><p>{roomLabel(incident.target)}</p></div>}
        {isOfflineIncident(incident.type) ? (
          offlineFact && (
            <div>
              <p className="text-slate-500">{offlineFact.label}</p>
              <p className="font-medium" data-testid="offline-duration">{offlineFact.value}</p>
            </div>
          )
        ) : (
          <div>
            <p className="text-slate-500">{isAcIncident(incident.type) ? 'ค่าประมาณที่ทำให้เกิดเหตุ' : incident.type === 'temp_out_of_range' ? 'อุณหภูมิที่ทำให้เกิดเหตุ' : 'ค่าที่ทำให้เกิดเหตุ'}</p>
            <p className="font-medium">
              {incident.type === 'temp_out_of_range'
                ? tempWithRange(incident.trigger_value, { min: settings?.temp_min, max: settings?.temp_max }) ?? '-'
                : formatTriggerValue(incident.type, incident.trigger_value)}
            </p>
            {isAcIncident(incident.type) && <p className="text-xs text-slate-500">{ESTIMATE_NOTE}</p>}
          </div>
        )}
        {!isOfflineIncident(incident.type) && recovered && (
          <div><p className="text-slate-500">{recovered.label}</p><p className="font-medium" data-testid="clear-value">{recovered.value}</p></div>
        )}
        {flapCount(incident) > 0 && (
          <div><p className="text-slate-500">หลุดซ้ำ</p><p className="font-medium" data-testid="flap-count">{flapCount(incident)} ครั้ง</p></div>
        )}
        {/* opened / closed together on one row, on the same 4 columns as the row above; the longer lines (เกินเกณฑ์นาน, impact, what to check) follow */}
        <div className="col-span-2 md:col-span-4 grid grid-cols-2 md:grid-cols-4 gap-3" data-testid="incident-times">
          <div><p className="text-slate-500">เปิดเมื่อ</p><p>{formatDateTime(incident.opened_at)}</p></div>
          {incident.closed_at && <div><p className="text-slate-500">ปิดเมื่อ</p><p>{formatDateTime(incident.closed_at)}</p></div>}
          {flapCount(incident) > 0 && lastReopenedAt(incident) !== null && (
            <div><p className="text-slate-500">หลุดอีกครั้งล่าสุด</p><p data-testid="last-reopened">{formatDateTime(lastReopenedAt(incident))}</p></div>
          )}
        </div>
        {!isOfflineIncident(incident.type) && overLine && (
          <div className="col-span-2 md:col-span-4"><p className="text-slate-500">{overLine.label}</p><p className="font-medium" data-testid="over-range">{overLine.value}</p></div>
        )}
        {impact && (
          <div className="col-span-2 md:col-span-4"><p className="text-slate-500">{impact.label}</p><p className="font-medium" data-testid="gateway-impact">{impact.value}</p></div>
        )}
        {checkHint && (
          <div className="col-span-2 md:col-span-4"><p className="text-slate-500">ควรตรวจ</p><p className="font-medium" data-testid="check-hint">{checkHint}</p></div>
        )}
      </section>

      {canAct && (
        <section className="bg-white rounded-xl shadow p-4 space-y-3">
          <h2 className="font-medium">ดำเนินการ</h2>
          <label className="block text-sm">หมายเหตุ
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1000}
              rows={2}
              placeholder="เช่น โทรแจ้งช่างแอร์แล้ว นัดเข้ามา 14:00"
              className="block w-full rounded-md border border-slate-300 px-2 py-1.5"
            />
          </label>
          <p className="text-xs text-slate-500">หมายเหตุจะถูกบันทึกไปพร้อมกับปุ่มที่กด หรือกด “เพิ่มหมายเหตุ” เพื่อบันทึกอย่างเดียว</p>
          {canRequest && telegram?.ok === false && (
            <div data-testid="telegram-missing">
              <Notice tone="warning">{NOT_SENT_REASON[telegram.reason] ?? NOT_SENT_REASON.no_chat} — ปุ่ม “แจ้งช่าง” จะบันทึกไว้ในระบบเท่านั้น ไม่มีข้อความไปถึงช่าง ต้องโทรแจ้งช่างเอง{user.role === 'admin' && <> · <Link to="/admin/telegram" className="underline font-medium">ตั้งค่า Telegram</Link></>}</Notice>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {canRequest && (
              <button type="button" disabled={busy} onClick={() => act('request-technician', noteBody)} className="rounded-md bg-amber-600 text-white px-4 py-1.5 font-medium hover:bg-amber-700 disabled:opacity-50">
                แจ้งช่าง
              </button>
            )}
            {canResolve && (
              <button type="button" disabled={busy} onClick={() => repaired(noteBody)} className="rounded-md bg-green-600 text-white px-4 py-1.5 font-medium hover:bg-green-700 disabled:opacity-50">
                ซ่อมแล้ว
              </button>
            )}
            <button type="button" disabled={busy || !note.trim()} title={note.trim() ? undefined : 'พิมพ์หมายเหตุก่อน'} onClick={() => act('notes', { note: note.trim() })} className="rounded-md border border-slate-300 px-4 py-1.5 disabled:opacity-50">
              เพิ่มหมายเหตุ
            </button>
          </div>
        </section>
      )}

      <AroundChart incident={incident} />

      {confirmDialog}

      <section className="bg-white rounded-xl shadow p-4">
        <h2 className="font-medium mb-2">ไทม์ไลน์</h2>
        <ol className="space-y-2 text-sm">
          {(incident.events ?? []).map((e) => (
            <li key={e.id} className="border-l-2 border-slate-300 pl-3">
              <span className="text-slate-500">{formatDateTime(e.at)}</span>{' '}
              <span className="font-medium">{eventLabel(e)}</span>
              <span className="text-slate-500"> · {e.actor_name ?? 'ระบบ'}</span>
              {e.note && <p className="text-slate-700">{e.note}</p>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
