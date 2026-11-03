import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../api.js';
import { useFallbackPolling, useSocket } from '../hooks/useSocket.js';
import { formatDateTime } from '../lib/format.js';
import { STATE_LABEL, TYPE_TITLE, stateLabel, typeTitle } from '../lib/incidents.js';

export default function IncidentsPage() {
  const [state, setState] = useState('');
  const [type, setType] = useState('');
  const [incidents, setIncidents] = useState([]);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    const q = new URLSearchParams({ limit: '100' });
    if (state) q.set('state', state);
    if (type) q.set('type', type);
    return apiFetch(`/api/incidents?${q}`)
      .then((d) => setIncidents(d.incidents ?? []))
      .catch(() => setError('โหลดรายการเหตุการณ์ไม่สำเร็จ'));
  }, [state, type]);

  useEffect(() => {
    setError(null);
    load();
  }, [load]);

  useSocket('incident:changed', load);
  useFallbackPolling(load);

  const sel = 'block rounded border px-2 py-1';
  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">เหตุการณ์</h1>
      <div className="flex flex-wrap gap-3">
        <label className="text-sm">สถานะ
          <select value={state} onChange={(e) => setState(e.target.value)} className={sel}>
            <option value="">ทั้งหมด</option>
            {Object.entries(STATE_LABEL).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
        </label>
        <label className="text-sm">ประเภท
          <select value={type} onChange={(e) => setType(e.target.value)} className={sel}>
            <option value="">ทั้งหมด</option>
            {Object.entries(TYPE_TITLE).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
        </label>
      </div>
      {error && <p role="alert" className="text-red-600">{error}</p>}
      <section className="bg-white rounded-xl shadow p-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-slate-500"><th>ประเภท</th><th>เป้าหมาย</th><th>ห้อง</th><th>เปิดเมื่อ</th><th>สถานะ</th></tr>
          </thead>
          <tbody>
            {incidents.map((i) => (
              <tr key={i.id} className="border-t">
                <td className="py-1"><Link className="text-sky-700 underline" to={`/incidents/${i.id}`}>{typeTitle(i.type)}</Link></td>
                <td>{i.target?.name ?? '-'}</td>
                <td>{i.target?.roomName ?? '-'}</td>
                <td>{formatDateTime(i.opened_at)}</td>
                <td>{stateLabel(i.state)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {incidents.length === 0 && <p className="text-slate-500 mt-2">ไม่มีเหตุการณ์</p>}
      </section>
    </div>
  );
}
