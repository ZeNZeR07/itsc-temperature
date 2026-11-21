import { useCallback, useEffect, useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiFetch } from '../api.js';
import { useFallbackPolling, useSocket } from '../hooks/useSocket.js';
import { ESTIMATE_NOTE, formatAgo, formatDateTime, formatDayTime } from '../lib/format.js';
import { roomLabel } from '../lib/rooms.js';
import { bkkYmd, dayEndMs, dayStartMs } from '../lib/thaiDate.js';
import { STATE_LABEL, TYPE_TITLE, flapCount, incidentValueText, isAcIncident, lastReopenedAt, offlineFactOf, stateLabel, stateTone, typeTitle } from '../lib/incidents.js';
import TargetLink from '../components/TargetLink.jsx';
import Field from '../components/Field.jsx';
import ThaiDatePicker from '../components/ThaiDatePicker.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import LoadingState from '../components/LoadingState.jsx';
import EmptyState from '../components/EmptyState.jsx';
import Notice from '../components/Notice.jsx';

const LIMIT = 100;
// No ?state= means "ยังไม่ปิด": what still needs somebody. "all" is the old "ทั้งหมด" (the API gets no state at all).
const DEFAULT_STATE = 'active';

// One incident table. On a phone each row is a two-line card (type + target / centre · time · state): the value column is dropped,
// it is on the detail page. data-cell names the cells for the card CSS (index.css .incident-cards).
function IncidentTable({ rows }) {
  return (
    <table className="data-table table-stack incident-cards">
      <thead>
        <tr><th>ประเภท</th><th>เป้าหมาย</th><th>ศูนย์</th><th>ค่า</th><th>เปิดเมื่อ</th><th>สถานะ</th></tr>
      </thead>
      <tbody>
        {rows.map((i) => (
          <tr key={i.id} className={i.state === 'open' ? 'bg-red-50/50' : undefined}>
            <td data-cell="type">
              <Link className="font-medium text-sky-700 underline" to={`/incidents/${i.id}`}>{typeTitle(i.type, i.detail)}</Link>
            </td>
            <td data-cell="target"><TargetLink incident={i} /></td>
            {/* a gateway belongs to no centre: no empty "ศูนย์ -" on the phone card */}
            <td data-cell="centre" title={roomLabel(i.target)} className={i.target_kind === 'gateway' ? 'hide-mobile' : undefined}>{roomLabel(i.target)}</td>
            <td data-cell="value" data-label="ค่า" className="hide-mobile" title={isAcIncident(i.type) ? ESTIMATE_NOTE : undefined}>
              <ValueCell incident={i} />
            </td>
            <td data-cell="time">
              <span>
                {/* the card line is short: day + time without the year on a phone */}
                <span className="hidden sm:inline">{formatDateTime(i.opened_at)}</span>
                <span className="sm:hidden">{formatDayTime(i.opened_at)}</span>
                <span className="block text-xs text-slate-500 hide-mobile">{formatAgo(i.opened_at)}</span>
                {flapCount(i) > 0 && lastReopenedAt(i) !== null && (
                  <span className="block text-xs text-slate-500 hide-mobile">หลุดอีกครั้ง {formatAgo(lastReopenedAt(i))}</span>
                )}
              </span>
            </td>
            <td data-cell="state"><StatusBadge tone={stateTone(i.state)}>{stateLabel(i.state)}</StatusBadge></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// "ปิดแล้ว (N) ▸": the closed incidents stay out of the way until somebody asks for them.
function ClosedSection({ rows, open, onToggle }) {
  const id = useId();
  const count = rows.length >= LIMIT ? `${LIMIT}+` : String(rows.length);
  return (
    <section className="bg-white rounded-xl shadow p-4" data-testid="closed-incidents">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle}
        className="flex w-full items-center gap-2 text-left font-medium text-slate-700 hover:text-slate-900">
        <span aria-hidden="true" className="text-slate-500">{open ? '▾' : '▸'}</span>
        ปิดแล้ว ({count})
      </button>
      {open && <div id={id} className="mt-2"><IncidentTable rows={rows} /></div>}
    </section>
  );
}

// The "ค่า" cell: an offline incident shows the Telegram line as label + value; flaps add "หลุดซ้ำ N ครั้ง" underneath.
function ValueCell({ incident: i }) {
  const fact = offlineFactOf(i);
  return (
    <>
      {fact ? (
        <span data-testid="offline-fact">
          <span className="block text-xs text-slate-500">{fact.label}</span>
          {fact.value}
        </span>
      ) : incidentValueText(i)}
      {flapCount(i) > 0 && <span className="block text-xs text-slate-500">หลุดซ้ำ {flapCount(i)} ครั้ง</span>}
    </>
  );
}

export default function IncidentsPage() {
  // Filters live in the URL so the dashboard can link to "open incidents" and links can be shared.
  const [params, setParams] = useSearchParams();
  const state = params.get('state') ?? DEFAULT_STATE;
  const grouped = state === DEFAULT_STATE; // "ยังไม่ปิด" + the collapsed closed ones
  const type = params.get('type') ?? '';
  const roomId = /^\d+$/.test(params.get('roomId') ?? '') ? params.get('roomId') : '';
  // only opened-from filter: the dashboard's 7-day card links with from=<ms>
  const from = /^\d{1,15}$/.test(params.get('from') ?? '') ? params.get('from') : '';
  const to = /^\d{1,15}$/.test(params.get('to') ?? '') ? params.get('to') : '';
  // the pickers show Asia/Bangkok calendar days. A from= that is not a day start (dashboard link: "7 days ago, now") still fills
  // the picker with its day; the exact time is kept (the count on the dashboard card matches it) and shown in a note line.
  const fromIsDayStart = from !== '' && dayStartMs(bkkYmd(Number(from))) === Number(from);
  const fromDay = from ? bkkYmd(Number(from)) : '';
  const toDay = to ? bkkYmd(Number(to)) : '';
  const dateError = from && to && Number(to) < Number(from) ? 'วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่มต้น' : null;
  const [incidents, setIncidents] = useState(null);
  const [closed, setClosed] = useState([]); // only loaded while the view is "ยังไม่ปิด"
  const [showClosed, setShowClosed] = useState(false);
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
    // the default view keeps the URL clean
    if (e.target.value && !(key === 'state' && e.target.value === DEFAULT_STATE)) next.set(key, e.target.value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const setDateFilter = (key, edge) => (ymd) => {
    const next = new URLSearchParams(params);
    if (ymd) next.set(key, String(edge(ymd)));
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const load = useCallback(() => {
    const query = (st) => {
      const q = new URLSearchParams({ limit: String(LIMIT) });
      if (st) q.set('state', st);
      if (type) q.set('type', type);
      if (roomId) q.set('roomId', roomId);
      if (from) q.set('from', from);
      if (to && !dateError) q.set('to', to);
      return `/api/incidents?${q}`;
    };
    const main = apiFetch(query(state === 'all' ? '' : state)).then((d) => d.incidents ?? []);
    const closedOnes = grouped ? apiFetch(query('closed')).then((d) => d.incidents ?? []) : Promise.resolve([]);
    return Promise.all([main, closedOnes])
      .then(([rows, done]) => {
        setIncidents(rows);
        setClosed(done);
        setError(null);
      })
      .catch(() => setError('โหลดรายการเหตุการณ์ไม่สำเร็จ'));
  }, [state, grouped, type, roomId, from, to, dateError]);

  useEffect(() => {
    setError(null);
    load();
  }, [load]);

  useSocket('incident:changed', load);
  useFallbackPolling(load);

  // what to try when the list is empty: the filter that is hiding things, else the closed ones, else "nothing happened yet"
  const emptyHint = (state !== DEFAULT_STATE && params.has('state')) || type ? 'ลองเปลี่ยนตัวกรองเป็น “ทั้งหมด”'
    : from || to ? 'ลองล้างตัวกรองช่วงเวลา'
      : roomId ? 'ลองล้างตัวกรองศูนย์'
        : closed.length > 0 ? 'ทุกเรื่องปิดแล้ว ดูย้อนหลังได้ที่ “ปิดแล้ว” ด้านล่าง'
          : 'เมื่อระบบตรวจพบความผิดปกติ เหตุการณ์จะแสดงที่นี่';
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
            <option value="active">ยังไม่ปิด</option>
            <option value="all">ทั้งหมด</option>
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
        <Field label="ตั้งแต่วันที่">
          <ThaiDatePicker value={fromDay} onChange={setDateFilter('from', dayStartMs)} clearable />
        </Field>
        <Field label="ถึงวันที่" error={dateError}>
          <ThaiDatePicker value={toDay} onChange={setDateFilter('to', dayEndMs)} clearable />
        </Field>
      </div>
      {roomId && (
        <p className="text-sm text-slate-600">
          {`แสดงเฉพาะเหตุการณ์ของศูนย์ ${filterRoom ? roomLabel({ roomName: filterRoom.name, roomArchived: filterRoom.archived_at != null }) : '…'}`}{' '}
          <button type="button" className="text-sky-700 underline" onClick={clearParam('roomId')}>
            ล้างตัวกรองศูนย์
          </button>
        </p>
      )}
      {from && !fromIsDayStart && (
        <p className="text-sm text-slate-600">
          แสดงเฉพาะเหตุการณ์ตั้งแต่ {formatDateTime(Number(from))}{' '}
          <button type="button" className="text-sky-700 underline" onClick={clearParam('from')}>
            ล้างตัวกรองช่วงเวลา
          </button>
        </p>
      )}
      {error && <Notice tone="error" onRetry={load}>{error}</Notice>}
      {incidents !== null && (
        <section className="bg-white rounded-xl shadow p-4">
          {incidents.length === 0 ? (
            <EmptyState title={grouped ? 'ยังไม่มีเหตุการณ์ค้าง' : 'ไม่พบเหตุการณ์ตามตัวกรองนี้'}>
              {emptyHint}
            </EmptyState>
          ) : (
            <>
              <IncidentTable rows={incidents} />
              {incidents.some((i) => isAcIncident(i.type)) && <p className="mt-2 text-xs text-slate-500">{ESTIMATE_NOTE}</p>}
              <p className="mt-2 text-xs text-slate-500">
                {incidents.length >= LIMIT ? `แสดง ${LIMIT} รายการล่าสุด ใช้ตัวกรองเพื่อหาเหตุการณ์ที่เก่ากว่า` : `ทั้งหมด ${incidents.length} รายการ`}
              </p>
            </>
          )}
        </section>
      )}
      {incidents === null && !error && <section className="bg-white rounded-xl shadow p-4"><LoadingState /></section>}
      {grouped && incidents !== null && closed.length > 0 && (
        <ClosedSection rows={closed} open={showClosed} onToggle={() => setShowClosed((v) => !v)} />
      )}
    </div>
  );
}
