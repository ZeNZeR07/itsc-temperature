import { useEffect, useState } from 'react';
import { NEVER_REPORTED } from '../lib/sensorStatusText.js';
import { Link } from 'react-router-dom';
import { apiFetch } from '../api.js';
import { reasonText } from '../lib/acReason.js';
import { ESTIMATE_NOT_ENOUGH, ESTIMATE_NOTE, formatDateTime, formatEstimate, formatTemp } from '../lib/format.js';
import { stateLabel, typeTitle } from '../lib/incidents.js';
import { acKindText } from './acKind.js';

const metres = (v) => Number(v).toFixed(2);

/**
 * Read-only detail of one AC on the floor plan (all roles): position, nearest sensors, the estimate (or why there
 * is none) and its incident counts for 7 / 30 days. Data: GET /api/ac-units/:id/stats. No confidence figure is shown.
 * `refreshKey` re-fetches when the live estimate changes. `onClose` is optional (admins close it with the edit panel next to it).
 */
export default function AcDetailPanel({ ac, refreshKey = null, onClose }) {
  const [stats, setStats] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    apiFetch(`/api/ac-units/${ac.id}/stats`)
      .then((d) => {
        if (!live) return;
        setStats(d);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [ac.id, refreshKey]);

  // The stats are for the AC that was clicked; ignore a stale response for another one.
  const data = stats && stats.acId === ac.id ? stats : null;
  const reason = data ? reasonText(data.reason) : null;

  return (
    <aside aria-label="รายละเอียดแอร์" className="w-full lg:w-72 shrink-0 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-start justify-between gap-2">
        <h2 className="font-semibold">
          แอร์ {ac.code}
          {(data?.name ?? ac.name) && <span className="ml-1 font-normal text-slate-600">{data?.name ?? ac.name}</span>}
        </h2>
        {onClose && <button type="button" onClick={onClose} aria-label="ปิดรายละเอียด" className="rounded border px-2 text-sm">ปิด</button>}
      </div>

      <p data-testid="ac-detail-kind" className="text-sm text-slate-600">{acKindText(ac.kind !== undefined ? ac : (data ?? ac))}</p>

      {failed && !data && <p role="alert" className="text-sm text-red-600">โหลดรายละเอียดแอร์ไม่สำเร็จ</p>}
      {!data && !failed && <p className="text-sm text-slate-500" aria-busy="true">กำลังโหลด...</p>}

      {data && (
        <>
          <p className="text-sm text-slate-600">
            {data.roomName ? `${data.roomName} · ` : ''}ตำแหน่ง x {metres(data.x_m)} ม., y {metres(data.y_m)} ม.
          </p>

          <div className="text-sm">
            <p>
              อุณหภูมิที่แอร์ (ค่าประมาณ):{' '}
              <span data-testid="ac-detail-estimate" className="font-medium">
                {data.estimate ? formatEstimate(data.estimate.est_temp, data.estimate.enough) : ESTIMATE_NOT_ENOUGH}
              </span>
            </p>
            {reason && <p className="text-amber-800">{reason}</p>}
            <p className="text-xs text-slate-500">{ESTIMATE_NOTE}</p>
          </div>

          <div className="text-sm">
            <h3 className="font-medium">เซนเซอร์ใกล้เคียง</h3>
            {data.nearestSensors.length === 0 ? (
              <p className="text-slate-500">ยังไม่มีเซนเซอร์ที่วางบนผัง</p>
            ) : (
              <ul className="space-y-0.5">
                {data.nearestSensors.map((s) => (
                  <li key={s.sensorId}>
                    {s.name}{s.simulated ? ' (จำลอง)' : ''} · ห่าง {Number(s.distance_m).toFixed(1)} ม. · {s.online ? formatTemp(s.temp) : s.neverReported ? NEVER_REPORTED : 'ออฟไลน์'}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="text-sm">
            <h3 className="font-medium">เหตุการณ์ของแอร์นี้</h3>
            <p>
              7 วัน: <span data-testid="ac-count-7d" className="font-medium">{data.incidents.count7d}</span> ครั้ง ·
              30 วัน: <span data-testid="ac-count-30d" className="font-medium">{data.incidents.count30d}</span> ครั้ง
            </p>
            {data.incidents.latest.length === 0 ? (
              <p className="text-slate-500">ยังไม่เคยมีเหตุการณ์</p>
            ) : (
              <ul className="space-y-0.5">
                {data.incidents.latest.map((i) => (
                  <li key={i.id}>
                    <Link to={`/incidents/${i.id}`} className="text-sky-700 underline">#{i.id} {typeTitle(i.type, i.detail)}</Link>
                    <span className="text-slate-600"> · {stateLabel(i.state)} · {formatDateTime(i.opened_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
