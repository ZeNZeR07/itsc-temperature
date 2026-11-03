import { useCallback, useEffect, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useParams } from 'react-router-dom';
import { apiFetch } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { useSocket } from '../hooks/useSocket.js';
import { usePublicSettings } from '../hooks/usePublicSettings.js';
import { errorMessage } from '../lib/errors.js';
import { formatDateTime, formatTemp } from '../lib/format.js';
import { ACTION_LABEL, stateLabel, typeTitle } from '../lib/incidents.js';

const HOUR = 3600 * 1000;
const hhmm = (ms) =>
  new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);

function AroundChart({ incident }) {
  const settings = usePublicSettings();
  const [points, setPoints] = useState([]);
  const isSensor = incident.target_kind === 'sensor';

  useEffect(() => {
    if (!isSensor) return;
    const from = incident.opened_at - HOUR;
    const to = incident.opened_at + HOUR;
    apiFetch(`/api/readings/history?sensorIds=${incident.target_id}&from=${from}&to=${to}&bucket=raw`)
      .then((d) => setPoints(d.series?.[0]?.points ?? []))
      .catch(() => {});
  }, [isSensor, incident.target_id, incident.opened_at]);

  if (!isSensor) return <p className="text-slate-500">ไม่มีกราฟสำหรับเป้าหมายประเภทนี้</p>;
  if (points.length === 0) return <p className="text-slate-500">ไม่มีข้อมูล</p>;
  return (
    <div style={{ width: '100%', height: 240 }}>
      <ResponsiveContainer>
        <LineChart data={points}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="ts" tickFormatter={hhmm} />
          <YAxis domain={['auto', 'auto']} unit="°C" />
          <Tooltip labelFormatter={hhmm} />
          {settings && <ReferenceLine y={settings.temp_min} stroke="#2563eb" strokeDasharray="4 4" />}
          {settings && <ReferenceLine y={settings.temp_max} stroke="#dc2626" strokeDasharray="4 4" />}
          <ReferenceLine x={incident.opened_at} stroke="#64748b" />
          <Line dataKey="avg" stroke="#0284c7" dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function IncidentDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const canAct = user.role === 'staff' || user.role === 'admin';
  const [incident, setIncident] = useState(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);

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
    try {
      await apiFetch(`/api/incidents/${id}/${path}`, { method: 'POST', body });
      setNote('');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (!incident) return error ? <p role="alert" className="text-red-600">{error}</p> : <p className="text-slate-500">กำลังโหลด...</p>;

  const noteBody = note.trim() ? { note: note.trim() } : {};
  const canRequest = incident.state === 'open';
  const canResolve = incident.state === 'open' || incident.state === 'technician_requested';

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">{typeTitle(incident.type)}</h1>
      {error && <p role="alert" className="text-red-600">{error}</p>}

      <section className="bg-white rounded-xl shadow p-4 grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
        <div><p className="text-slate-500">เป้าหมาย</p><p>{incident.target?.name ?? '-'}</p></div>
        <div><p className="text-slate-500">ห้อง</p><p>{incident.target?.roomName ?? '-'}</p></div>
        <div><p className="text-slate-500">เปิดเมื่อ</p><p>{formatDateTime(incident.opened_at)}</p></div>
        <div><p className="text-slate-500">สถานะ</p><p data-testid="state">{stateLabel(incident.state)}</p></div>
        <div><p className="text-slate-500">ค่าที่ทำให้เกิดเหตุ</p><p>{formatTemp(incident.trigger_value ?? null)}</p></div>
        {incident.detail?.confidence != null && (
          <div><p className="text-slate-500">ความมั่นใจ</p><p>{Math.round(incident.detail.confidence * 100)}%</p></div>
        )}
        {incident.closed_at && <div><p className="text-slate-500">ปิดเมื่อ</p><p>{formatDateTime(incident.closed_at)}</p></div>}
      </section>

      <section className="bg-white rounded-xl shadow p-4">
        <h2 className="font-medium mb-2">กราฟ 2 ชั่วโมงรอบเวลาเปิดเหตุการณ์</h2>
        <AroundChart incident={incident} />
      </section>

      {canAct && (
        <section className="bg-white rounded-xl shadow p-4 space-y-2">
          <label className="block text-sm">หมายเหตุ
            <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} className="block w-full rounded border px-2 py-1" />
          </label>
          <div className="flex flex-wrap gap-2">
            {canRequest && (
              <button type="button" onClick={() => act('request-technician', noteBody)} className="rounded bg-amber-600 text-white px-3 py-1">แจ้งช่าง</button>
            )}
            {canResolve && (
              <button type="button" onClick={() => act('resolve', noteBody)} className="rounded bg-green-600 text-white px-3 py-1">ซ่อมแล้ว</button>
            )}
            <button type="button" disabled={!note.trim()} onClick={() => act('notes', { note: note.trim() })} className="rounded border px-3 py-1 disabled:opacity-50">
              เพิ่มหมายเหตุ
            </button>
          </div>
        </section>
      )}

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
