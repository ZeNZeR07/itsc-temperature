import { useCallback, useEffect, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Link, useParams } from 'react-router-dom';
import { apiFetch } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { useSocket } from '../hooks/useSocket.js';
import { usePublicSettings } from '../hooks/usePublicSettings.js';
import { errorMessage } from '../lib/errors.js';
import { ESTIMATE_NOTE, formatAgo, formatDateTime, formatTemp, formatTime } from '../lib/format.js';
import { ACTION_LABEL, formatTriggerValue, isAcIncident, nextStep, stateLabel, stateTone, targetName, typeTitle } from '../lib/incidents.js';
import PageHeader from '../components/PageHeader.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import LoadingState from '../components/LoadingState.jsx';
import Notice from '../components/Notice.jsx';
import { toast } from '../components/Toast.jsx';

const HOUR = 3600 * 1000;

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

  if (!isSensor) return <p className="text-slate-500">ไม่มีกราฟสำหรับเป้าหมายประเภทนี้</p>;
  if (points === null) return <LoadingState />;
  if (points.length === 0) return <p className="text-slate-500">ไม่มีข้อมูลอุณหภูมิในช่วงนี้</p>;
  return (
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
    </div>
  );
}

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

  async function act(path, body) {
    setError(null);
    setBusy(true);
    try {
      await apiFetch(`/api/incidents/${id}/${path}`, { method: 'POST', body });
      setNote('');
      await load();
      toast(DONE_MESSAGE[path]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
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

  return (
    <div className="space-y-4">
      {back}
      <PageHeader title={typeTitle(incident.type)} description={`เหตุการณ์ #${incident.id} · เปิดเมื่อ ${formatAgo(incident.opened_at)}`} />
      {error && <Notice tone="error">{error}</Notice>}

      <section
        data-testid="next-step"
        className={`rounded-lg border-l-4 px-4 py-3 text-sm ${stillActive ? 'border-amber-500 bg-amber-50 text-amber-950' : 'border-green-600 bg-green-50 text-green-900'}`}
      >
        <p className="font-semibold">{stillActive ? 'ต้องทำอะไรต่อ' : 'สถานะ'}</p>
        <p>{nextStep(incident.state, user.role)}</p>
      </section>

      <section className="bg-white rounded-xl shadow p-4 grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
        <div><p className="text-slate-500">สถานะ</p><StatusBadge data-testid="state" tone={stateTone(incident.state)}>{stateLabel(incident.state)}</StatusBadge></div>
        <div><p className="text-slate-500">เป้าหมาย</p><p className="font-medium">{targetName(incident)}</p></div>
        <div><p className="text-slate-500">ห้อง</p><p>{incident.target?.roomName ?? '-'}</p></div>
        <div>
          <p className="text-slate-500">{isAcIncident(incident.type) ? 'ค่าประมาณที่ทำให้เกิดเหตุ' : 'ค่าที่ทำให้เกิดเหตุ'}</p>
          <p className="font-medium">{formatTriggerValue(incident.type, incident.trigger_value)}</p>
          {isAcIncident(incident.type) && <p className="text-xs text-slate-500">{ESTIMATE_NOTE}</p>}
        </div>
        <div><p className="text-slate-500">เปิดเมื่อ</p><p>{formatDateTime(incident.opened_at)}</p></div>
        {incident.closed_at && <div><p className="text-slate-500">ปิดเมื่อ</p><p>{formatDateTime(incident.closed_at)}</p></div>}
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
          <div className="flex flex-wrap gap-2">
            {canRequest && (
              <button type="button" disabled={busy} onClick={() => act('request-technician', noteBody)} className="rounded-md bg-amber-600 text-white px-4 py-1.5 font-medium hover:bg-amber-700 disabled:opacity-50">
                แจ้งช่าง
              </button>
            )}
            {canResolve && (
              <button type="button" disabled={busy} onClick={() => act('resolve', noteBody)} className="rounded-md bg-green-600 text-white px-4 py-1.5 font-medium hover:bg-green-700 disabled:opacity-50">
                ซ่อมแล้ว
              </button>
            )}
            <button type="button" disabled={busy || !note.trim()} onClick={() => act('notes', { note: note.trim() })} className="rounded-md border border-slate-300 px-4 py-1.5 disabled:opacity-50">
              เพิ่มหมายเหตุ
            </button>
          </div>
        </section>
      )}

      <section className="bg-white rounded-xl shadow p-4">
        <h2 className="font-medium mb-2">กราฟ 2 ชั่วโมงรอบเวลาเปิดเหตุการณ์</h2>
        <AroundChart incident={incident} />
      </section>

      <section className="bg-white rounded-xl shadow p-4">
        <h2 className="font-medium mb-2">ไทม์ไลน์</h2>
        <ol className="space-y-2 text-sm">
          {(incident.events ?? []).map((e) => (
            <li key={e.id} className="border-l-2 border-slate-300 pl-3">
              <span className="text-slate-500">{formatDateTime(e.at)}</span>{' '}
              <span className="font-medium">{ACTION_LABEL[e.action] ?? e.action}</span>
              <span className="text-slate-500"> · {e.actor_name ?? 'ระบบ'}</span>
              {e.note && <p className="text-slate-700">{e.note}</p>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
