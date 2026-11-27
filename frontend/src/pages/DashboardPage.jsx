import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../api.js';
import { sortSensors } from '../lib/sensorOrder.js';
import { useFallbackPolling, useSocket } from '../hooks/useSocket.js';
import { usePublicSettings } from '../hooks/usePublicSettings.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { centreStatus } from '../lib/centreStatus.js';
import { formatDate, formatDateTime, formatPercent, formatRange, formatTemp, formatTime, NO_DATA } from '../lib/format.js';
import { pickRoomId } from '../lib/rooms.js';
import KpiCard from '../dashboard/KpiCard.jsx';
import SensorCard, { STATUS_BADGE, sensorStatus } from '../dashboard/SensorCard.jsx';
import TrendChart from '../dashboard/TrendChart.jsx';
import RangePie from '../dashboard/RangePie.jsx';
import WeekCard from '../dashboard/WeekCard.jsx';
import PageHeader from '../components/PageHeader.jsx';
import LoadingState from '../components/LoadingState.jsx';
import EmptyState from '../components/EmptyState.jsx';
import Notice from '../components/Notice.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import SimBadge from '../components/SimBadge.jsx';
import { BatteryLabel } from '../components/SensorHealth.jsx';

const SIX_HOURS = 6 * 3600 * 1000;
const WEEK_REFRESH_MS = 5 * 60_000;
const LOAD_ERROR = 'โหลดข้อมูลไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่';
// Problems first: out of range, then offline, then normal.
const RANK = { out: 0, offline: 1, never: 2, ok: 3 };

const BAR_STYLE = {
  ok: 'border-green-600 bg-green-50 text-green-900',
  danger: 'border-red-600 bg-red-50 text-red-900',
  offline: 'border-slate-500 bg-slate-200 text-slate-800',
  never: 'border-slate-300 bg-slate-50 text-slate-700',
  warning: 'border-amber-500 bg-amber-50 text-amber-900',
};

// One line for the whole centre, worst first. Which sensors are affected is shown once, by the cards below (problems on top).
// Only roles that can press "แจ้งช่าง" (staff, admin) are told where to do it.
function StatusBar({ status, canAct }) {
  if (!status) return null;
  return (
    <div data-testid="status-bar" data-tone={status.tone} role="status" className={`rounded-lg border-l-4 px-4 py-3 ${BAR_STYLE[status.tone]}`}>
      <p className="font-semibold">{status.text}</p>
      {status.problems && (
        <p className="text-sm mt-0.5">
          {canAct ? 'ดูรายละเอียดและกดแจ้งช่างได้ที่ ' : 'ดูรายละเอียดได้ที่ '}
          <Link to="/incidents?state=active" className="text-sky-700 underline">เหตุการณ์</Link>
        </p>
      )}
    </div>
  );
}

export default function DashboardPage() {
  const settings = usePublicSettings();
  const { user } = useAuth();
  const canAct = user?.role === 'staff' || user?.role === 'admin';
  const [rooms, setRooms] = useState(null);
  const [roomId, setRoomId] = useState(null);
  const [sensors, setSensors] = useState(null);
  const [summary, setSummary] = useState(null);
  const [week, setWeek] = useState(null);
  const [weekError, setWeekError] = useState(false);
  const [series, setSeries] = useState([]);
  const [error, setError] = useState(null);

  const loadRooms = useCallback(() => {
    setError(null);
    apiFetch('/api/rooms')
      .then((d) => {
        const list = d.rooms ?? [];
        setRooms(list);
        setRoomId((cur) => pickRoomId(cur, list));
      })
      .catch(() => setError(LOAD_ERROR));
  }, []);

  useEffect(() => {
    loadRooms();
  }, [loadRooms]);

  const loadSummary = useCallback(() => {
    if (roomId == null) return;
    apiFetch(`/api/dashboard/summary?roomId=${roomId}`).then(setSummary).catch(() => {});
  }, [roomId]);

  // Weekly figures change slowly (and the query scans 7 days of readings), so they refresh far less often.
  const loadWeek = useCallback(() => {
    if (roomId == null) return;
    apiFetch(`/api/dashboard/week?roomId=${roomId}`)
      .then((d) => {
        setWeek(d);
        setWeekError(false);
      })
      .catch(() => setWeekError(true));
  }, [roomId]);

  const loadLatest = useCallback(() => {
    if (roomId == null) return Promise.resolve();
    return apiFetch(`/api/readings/latest?roomId=${roomId}`)
      .then((d) => {
        setSensors(d.sensors ?? []);
        setError(null);
      })
      .catch(() => setError(LOAD_ERROR));
  }, [roomId]);

  const sensorCount = sensors?.length ?? 0;
  const loadHistory = useCallback(() => {
    if (roomId == null || !sensors || sensors.length === 0) return;
    const to = Date.now();
    const ids = sensors.map((s) => s.sensorId).join(',');
    apiFetch(`/api/readings/history?sensorIds=${ids}&from=${to - SIX_HOURS}&to=${to}&bucket=1m`)
      .then((d) => setSeries(d.series ?? []))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, sensorCount]);

  useEffect(() => {
    loadLatest();
    loadSummary();
    const t = setInterval(loadSummary, 60_000);
    return () => clearInterval(t);
  }, [loadLatest, loadSummary]);

  useEffect(() => {
    loadWeek();
    const t = setInterval(loadWeek, WEEK_REFRESH_MS);
    return () => clearInterval(t);
  }, [loadWeek]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  useFallbackPolling(() => {
    loadLatest();
    loadSummary();
  });

  useSocket('reading:new', (r) => {
    setSensors((prev) =>
      (prev ?? []).map((s) =>
        s.sensorId === r.sensorId
          ? {
              ...s,
              ts: r.ts,
              temp: r.temp,
              humidity: r.humidity,
              battery: r.battery,
              rssi: r.rssi,
              online: true,
              neverReported: false,
              inRange: settings ? r.temp >= settings.temp_min && r.temp <= settings.temp_max : s.inRange,
            }
          : s,
      ),
    );
  });

  const tMin = settings?.temp_min ?? summary?.tempMin;
  const tMax = settings?.temp_max ?? summary?.tempMax;
  const list = useMemo(() => sortSensors(sensors ?? []), [sensors]); // added order; the status ranking below keeps it within a rank
  const names = useMemo(() => Object.fromEntries(list.map((s) => [s.sensorId, s.name])), [list]);
  const ordered = useMemo(
    () => [...list].sort((a, b) => RANK[sensorStatus(a)] - RANK[sensorStatus(b)]),
    [list],
  );

  const header = (
    <PageHeader
      title="ภาพรวม"
      description="ค่าอุณหภูมิสดของแต่ละศูนย์ เซนเซอร์ที่ผิดปกติจะแสดงไว้ด้านบนสุด"
      actions={
        rooms?.length > 0 && (
          <select
            aria-label="เลือกศูนย์"
            value={roomId ?? ''}
            onChange={(e) => {
              setRoomId(Number(e.target.value));
              setSensors(null);
              setSummary(null);
              setWeek(null);
              setWeekError(false);
              setSeries([]);
            }}
            className="max-w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5"
          >
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        )
      }
    >
      {tMin != null && tMax != null && (
        <p className="mt-1">
          <StatusBadge tone="info">{`เกณฑ์ ${formatRange(tMin, tMax)}`}</StatusBadge>
        </p>
      )}
    </PageHeader>
  );

  if (error && (rooms === null || sensors === null)) {
    return (
      <div className="space-y-4">
        {header}
        <Notice tone="error" onRetry={rooms === null ? loadRooms : loadLatest}>
          {error}
        </Notice>
      </div>
    );
  }
  if (rooms === null || (rooms.length > 0 && sensors === null)) {
    return (
      <div className="space-y-4">
        {header}
        <LoadingState />
      </div>
    );
  }
  if (rooms.length === 0) {
    return (
      <div className="space-y-4">
        {header}
        <EmptyState title="ยังไม่มีศูนย์">ผู้ดูแลระบบต้องเพิ่มศูนย์ก่อน (เมนู ตั้งค่าศูนย์)</EmptyState>
      </div>
    );
  }

  const openIncidents = summary?.openIncidents ?? null;
  const status = centreStatus(list, Date.now(), openIncidents);

  return (
    <div className="space-y-4">
      {header}
      {error && <Notice tone="error" onRetry={loadLatest}>{error}</Notice>}

      <StatusBar status={status} canAct={canAct} />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="อุณหภูมิเฉลี่ย"
          value={formatTemp(summary?.avgTemp ?? null)}
          hint={summary && summary.avgTemp == null && summary.totalSensors > 0 && summary.onlineSensors === 0 ? 'ไม่มีเซนเซอร์ออนไลน์' : undefined}
        />
        <KpiCard
          label="เซนเซอร์ออนไลน์"
          value={summary ? `${summary.onlineSensors}/${summary.totalSensors}` : NO_DATA}
          tone={list.some((x) => sensorStatus(x) === 'offline') ? 'danger' : 'neutral'}
        />
        <KpiCard
          label="เหตุการณ์ที่ยังไม่ปิด"
          value={openIncidents == null ? NO_DATA : String(openIncidents)}
          tone={openIncidents > 0 ? 'danger' : 'neutral'}
          hint={openIncidents > 0 ? 'กดเพื่อดูและจัดการ' : undefined}
          // same set the number counts: open + แจ้งช่างแล้ว in this centre
          to={`/incidents?state=active${roomId != null ? `&roomId=${roomId}` : ''}`}
        />
        <KpiCard
          label="อัปเดตล่าสุด"
          value={summary?.lastUpdate ? formatTime(summary.lastUpdate) : NO_DATA}
          hint={summary?.lastUpdate ? formatDate(summary.lastUpdate) : undefined}
        />
      </div>

      {list.length === 0 ? (
        <EmptyState title="ยังไม่มีเซนเซอร์ในศูนย์นี้">ผู้ดูแลระบบต้องเพิ่มเซนเซอร์เข้าศูนย์นี้ก่อน (เมนู ตั้งค่าศูนย์)</EmptyState>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {ordered.map((s) => (
            <SensorCard key={s.sensorId} sensor={s} />
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <section className="lg:col-span-2 bg-white rounded-xl shadow p-4">
          <h2 className="font-medium mb-2">แนวโน้มอุณหภูมิ 6 ชั่วโมงล่าสุด</h2>
          <TrendChart series={series} names={names} tMin={tMin} tMax={tMax} hours={rooms?.find((r) => r.id === roomId)?.hours} />
        </section>
        <section className="bg-white rounded-xl shadow p-4">
          <h2 className="font-medium mb-2">สัดส่วนเวลาที่อยู่ในเกณฑ์ (24 ชั่วโมง)</h2>
          <RangePie pct={summary?.inRangePct24h ?? null} incomplete={!!summary && list.some((x) => sensorStatus(x) === 'offline')} coveragePct={summary?.coveragePct24h ?? null} minPct={summary?.coverageMinPct} closed={!!summary?.closedAllPeriod} />
        </section>
      </div>

      <WeekCard week={week} roomId={roomId} error={weekError} />

      {list.length > 0 && (
        // the cards above already show every one of these values, so the table is a collapsed extra for people who want a list
        <details className="bg-white rounded-xl shadow p-4">
          <summary className="cursor-pointer font-medium">{`ตารางค่าล่าสุดของทุกเซนเซอร์ (${list.length} ตัว)`}</summary>
          <table className="data-table table-stack mt-2">
            <thead>
              <tr>
                <th>เซนเซอร์</th>
                <th>สถานะ</th>
                <th>อุณหภูมิ</th>
                <th>ความชื้น</th>
                <th>แบตเตอรี่</th>
                <th>เวลา</th>
              </tr>
            </thead>
            <tbody>
              {ordered.map((s) => {
                const badge = STATUS_BADGE[sensorStatus(s)];
                return (
                  <tr key={s.sensorId}>
                    <td data-label="เซนเซอร์" className="font-medium"><span>{s.name} <SimBadge sensor={s} /></span></td>
                    <td data-label="สถานะ"><StatusBadge tone={badge.tone}>{badge.label}</StatusBadge></td>
                    <td data-label="อุณหภูมิ">{formatTemp(s.temp ?? null)}</td>
                    <td data-label="ความชื้น">{formatPercent(s.humidity ?? null)}</td>
                    <td data-label="แบตเตอรี่"><BatteryLabel value={s.battery} empty="ไม่มีข้อมูล" /></td>
                    <td data-label="เวลา">{s.ts ? formatDateTime(s.ts) : NO_DATA}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}
