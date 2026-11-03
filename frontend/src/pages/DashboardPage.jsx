import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../api.js';
import { useFallbackPolling, useSocket } from '../hooks/useSocket.js';
import { usePublicSettings } from '../hooks/usePublicSettings.js';
import { formatDateTime, formatTemp } from '../lib/format.js';
import KpiCard from '../dashboard/KpiCard.jsx';
import SensorCard from '../dashboard/SensorCard.jsx';
import TrendChart from '../dashboard/TrendChart.jsx';
import RangePie from '../dashboard/RangePie.jsx';

const SIX_HOURS = 6 * 3600 * 1000;

export default function DashboardPage() {
  const settings = usePublicSettings();
  const [rooms, setRooms] = useState([]);
  const [roomId, setRoomId] = useState(null);
  const [sensors, setSensors] = useState([]);
  const [summary, setSummary] = useState(null);
  const [series, setSeries] = useState([]);

  useEffect(() => {
    apiFetch('/api/rooms')
      .then((d) => {
        const list = d.rooms ?? [];
        setRooms(list);
        if (list.length) setRoomId((cur) => cur ?? list[0].id);
      })
      .catch(() => {});
  }, []);

  const loadSummary = useCallback(() => {
    if (roomId == null) return;
    apiFetch(`/api/dashboard/summary?roomId=${roomId}`).then(setSummary).catch(() => {});
  }, [roomId]);

  const loadLatest = useCallback(() => {
    if (roomId == null) return Promise.resolve();
    return apiFetch(`/api/readings/latest?roomId=${roomId}`)
      .then((d) => setSensors(d.sensors ?? []))
      .catch(() => {});
  }, [roomId]);

  const loadHistory = useCallback(() => {
    if (roomId == null || sensors.length === 0) return;
    const to = Date.now();
    const ids = sensors.map((s) => s.sensorId).join(',');
    apiFetch(`/api/readings/history?sensorIds=${ids}&from=${to - SIX_HOURS}&to=${to}&bucket=1m`)
      .then((d) => setSeries(d.series ?? []))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, sensors.length]);

  useEffect(() => {
    loadLatest();
    loadSummary();
    const t = setInterval(loadSummary, 60_000);
    return () => clearInterval(t);
  }, [loadLatest, loadSummary]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  useFallbackPolling(() => {
    loadLatest();
    loadSummary();
  });

  useSocket('reading:new', (r) => {
    setSensors((prev) =>
      prev.map((s) =>
        s.sensorId === r.sensorId
          ? {
              ...s,
              ts: r.ts,
              temp: r.temp,
              humidity: r.humidity,
              battery: r.battery,
              rssi: r.rssi,
              online: true,
              inRange: settings ? r.temp >= settings.temp_min && r.temp <= settings.temp_max : s.inRange,
            }
          : s,
      ),
    );
  });

  const tMin = settings?.temp_min ?? summary?.tempMin;
  const tMax = settings?.temp_max ?? summary?.tempMax;
  const names = useMemo(() => Object.fromEntries(sensors.map((s) => [s.sensorId, s.name])), [sensors]);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h1 className="text-lg font-semibold">ภาพรวม</h1>
        {rooms.length > 0 && (
          <select
            aria-label="เลือกห้อง"
            value={roomId ?? ''}
            onChange={(e) => setRoomId(Number(e.target.value))}
            className="rounded-md border border-slate-300 px-2 py-1"
          >
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard label="อุณหภูมิเฉลี่ย" value={formatTemp(summary?.avgTemp ?? null)} />
        <KpiCard label="เซนเซอร์ออนไลน์" value={summary ? `${summary.onlineSensors}/${summary.totalSensors}` : 'ไม่มีข้อมูล'} />
        <KpiCard label="เหตุการณ์ที่เปิดอยู่" value={summary ? String(summary.openIncidents) : 'ไม่มีข้อมูล'} />
        <KpiCard label="อัปเดตล่าสุด" value={summary?.lastUpdate ? formatDateTime(summary.lastUpdate) : 'ไม่มีข้อมูล'} />
      </div>

      {sensors.length === 0 ? (
        <p className="text-slate-500">ไม่มีข้อมูล</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {sensors.map((s) => (
            <SensorCard key={s.sensorId} sensor={s} />
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <section className="lg:col-span-2 bg-white rounded-xl shadow p-4">
          <h2 className="font-medium mb-2">แนวโน้มอุณหภูมิ 6 ชั่วโมงล่าสุด</h2>
          <TrendChart series={series} names={names} tMin={tMin} tMax={tMax} />
        </section>
        <section className="bg-white rounded-xl shadow p-4">
          <h2 className="font-medium mb-2">สัดส่วนในเกณฑ์ 24 ชั่วโมง</h2>
          <RangePie pct={summary?.inRangePct24h ?? null} />
        </section>
      </div>

      <section className="bg-white rounded-xl shadow p-4 overflow-x-auto">
        <h2 className="font-medium mb-2">ค่าล่าสุด</h2>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-slate-500">
              <th className="py-1">เซนเซอร์</th>
              <th>อุณหภูมิ</th>
              <th>ความชื้น</th>
              <th>แบตเตอรี่</th>
              <th>เวลา</th>
            </tr>
          </thead>
          <tbody>
            {sensors.map((s) => (
              <tr key={s.sensorId} className="border-t border-slate-100">
                <td className="py-1">{s.name}</td>
                <td>{formatTemp(s.temp ?? null)}</td>
                <td>{s.humidity != null ? `${s.humidity}%` : 'ไม่มีข้อมูล'}</td>
                <td>{s.battery != null ? `${s.battery}%` : 'ไม่มีข้อมูล'}</td>
                <td>{s.ts ? formatDateTime(s.ts) : 'ไม่มีข้อมูล'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
