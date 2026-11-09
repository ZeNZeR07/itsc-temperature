import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiFetch } from '../api.js';
import { useFallbackPolling, useSocket } from '../hooks/useSocket.js';
import { ESTIMATE_NOTE, formatAgo, formatDateTime } from '../lib/format.js';
import { roomLabel } from '../lib/rooms.js';
import { STATE_LABEL, TYPE_TITLE, flapCount, incidentValueText, isAcIncident, lastReopenedAt, stateLabel, stateTone, typeTitle } from '../lib/incidents.js';
import TargetLink from '../components/TargetLink.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import LoadingState from '../components/LoadingState.jsx';
import EmptyState from '../components/EmptyState.jsx';
import Notice from '../components/Notice.jsx';

const LIMIT = 100;

export default function IncidentsPage() {
  // Filters live in the URL so the dashboard can link to "open incidents" and links can be shared.
  const [params, setParams] = useSearchParams();
  const state = params.get('state') ?? '';
  const type = params.get('type') ?? '';
  const roomId = /^\d+$/.test(params.get('roomId') ?? '') ? params.get('roomId') : '';
  // only opened-from filter: the dashboard's 7-day card links with from=<ms>
  const from = /^\d{1,15}$/.test(params.get('from') ?? '') ? params.get('from') : '';
  const [incidents, setIncidents] = useState(null);
  const [error, setError] = useState(null);
  // name of the centre in the roomId filter (the archived-centre page links here), so the filter is never invisible
  const [filterRoom, setFilterRoom] = useState(null);

  useEffect(() => {
    setFilterRoom(null);
    if (!roomId) return undefined;
    let alive = true;
    apiFetch(`/api/rooms/${roomId}`)
      .then((d) => alive && setFilterRoom(d.room ?? null))
      .catch(() => {});
    return () => { alive = false; };
  }, [roomId]);

  const clearParam = (key) => () => {
    const next = new URLSearchParams(params);
    next.delete(key);
    setParams(next, { replace: true });
  };

  const setFilter = (key) => (e) => {
    const next = new URLSearchParams(params);
    if (e.target.value) next.set(key, e.target.value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const load = useCallback(() => {
    const q = new URLSearchParams({ limit: String(LIMIT) });
    if (state) q.set('state', state);
    if (type) q.set('type', type);
    if (roomId) q.set('roomId', roomId);
    if (from) q.set('from', from);
    return apiFetch(`/api/incidents?${q}`)
      .then((d) => {
        setIncidents(d.incidents ?? []);
        setError(null);
      })
      .catch(() => setError('โหลดรายการเหตุการณ์ไม่สำเร็จ'));
  }, [state, type, roomId, from]);

  useEffect(() => {
    setError(null);
    load();
  }, [load]);

  useSocket('incident:changed', load);
  useFallbackPolling(load);

  const sel = 'block rounded-md border border-slate-300 bg-white px-2 py-1.5';
  return (
    <div className="space-y-4">
      <PageHeader
        title="เหตุการณ์"
        description="เหตุการณ์ที่ระบบตรวจพบ กดที่ประเภทเพื่อดูรายละเอียด แจ้งช่าง หรือปิดเหตุการณ์"
      />
      <div className="flex flex-wrap gap-3">
        <label className="text-sm">สถานะ
          <select value={state} onChange={setFilter('state')} className={sel}>
            <option value="">ทั้งหมด</option>
            <option value="active">ยังไม่ปิด (เปิดอยู่ + แจ้งช่างแล้ว)</option>
            {Object.entries(STATE_LABEL).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
        </label>
        <label className="text-sm">ประเภท
          <select value={type} onChange={setFilter('type')} className={sel}>
            <option value="">ทั้งหมด</option>
            {Object.entries(TYPE_TITLE).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
        </label>
      </div>
      {roomId && (
        <p className="text-sm text-slate-600">
          {`แสดงเฉพาะเหตุการณ์ของศูนย์ ${filterRoom ? roomLabel({ roomName: filterRoom.name, roomArchived: filterRoom.archived_at != null }) : '…'}`}{' '}
          <button type="button" className="text-sky-700 underline" onClick={clearParam('roomId')}>
            ล้างตัวกรองศูนย์
          </button>
        </p>
      )}
      {from && (
        <p className="text-sm text-slate-600">
          แสดงเฉพาะเหตุการณ์ตั้งแต่ {formatDateTime(Number(from))}{' '}
          <button type="button" className="text-sky-700 underline" onClick={clearParam('from')}>
            ล้างตัวกรองช่วงเวลา
          </button>
        </p>
      )}
      {error && <Notice tone="error" onRetry={load}>{error}</Notice>}
      <section className="bg-white rounded-xl shadow p-4">
        {incidents === null ? (
          !error && <LoadingState />
        ) : incidents.length === 0 ? (
          <EmptyState title="ไม่มีเหตุการณ์ตามตัวกรองนี้">
            {state || type ? 'ลองเปลี่ยนตัวกรองเป็น “ทั้งหมด”' : from ? 'ลองล้างตัวกรองช่วงเวลา' : roomId ? 'ลองล้างตัวกรองศูนย์' : 'เมื่อระบบตรวจพบความผิดปกติ เหตุการณ์จะแสดงที่นี่'}
          </EmptyState>
        ) : (
          <>
            <table className="data-table table-stack">
              <thead>
                <tr><th>ประเภท</th><th>เป้าหมาย</th><th>ศูนย์</th><th>ค่า</th><th>เปิดเมื่อ</th><th>สถานะ</th></tr>
              </thead>
              <tbody>
                {incidents.map((i) => (
                  <tr key={i.id} className={i.state === 'open' ? 'bg-red-50/50' : undefined}>
                    <td data-label="ประเภท">
                      <Link className="font-medium text-sky-700 underline" to={`/incidents/${i.id}`}>{typeTitle(i.type)}</Link>
                    </td>
                    <td data-label="เป้าหมาย"><TargetLink incident={i} /></td>
                    {/* a gateway belongs to no centre: no empty "ศูนย์ -" row on the phone card */}
                    <td data-label="ศูนย์" className={i.target_kind === 'gateway' ? 'hide-mobile' : undefined}>{roomLabel(i.target)}</td>
                    <td data-label="ค่า" title={isAcIncident(i.type) ? ESTIMATE_NOTE : undefined}>
                      {flapCount(i) > 0 ? (
                        <span>
                          {incidentValueText(i)}
                          <span className="block text-xs text-slate-500">หลุดซ้ำ {flapCount(i)} ครั้ง</span>
                        </span>
                      ) : incidentValueText(i)}
                    </td>
                    <td data-label="เปิดเมื่อ">
                      <span>
                        {formatDateTime(i.opened_at)}
                        <span className="block text-xs text-slate-500">{formatAgo(i.opened_at)}</span>
                        {flapCount(i) > 0 && lastReopenedAt(i) !== null && (
                          <span className="block text-xs text-slate-500">หลุดอีกครั้ง {formatAgo(lastReopenedAt(i))}</span>
                        )}
                      </span>
                    </td>
                    <td data-label="สถานะ"><StatusBadge tone={stateTone(i.state)}>{stateLabel(i.state)}</StatusBadge></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {incidents.some((i) => isAcIncident(i.type)) && <p className="mt-2 text-xs text-slate-500">{ESTIMATE_NOTE}</p>}
            <p className="mt-2 text-xs text-slate-500">
              {incidents.length >= LIMIT ? `แสดง ${LIMIT} รายการล่าสุด ใช้ตัวกรองเพื่อหาเหตุการณ์ที่เก่ากว่า` : `ทั้งหมด ${incidents.length} รายการ`}
            </p>
          </>
        )}
      </section>
    </div>
  );
}
