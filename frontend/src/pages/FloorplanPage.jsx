import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import Plan2D from '../floorplan/Plan2D.jsx';
import { useFallbackPolling, useSocket } from '../hooks/useSocket.js';
import { usePublicSettings } from '../hooks/usePublicSettings.js';
import { errorMessage } from '../lib/errors.js';

// three.js is large: only load it when someone opens the 3D view.
const Plan3D = lazy(() => import('../floorplan/Plan3D.jsx'));

const TOOLS = [
  ['place-ac', 'วางแอร์'],
  ['place-sensor', 'วางเซนเซอร์'],
  ['move', 'เลื่อน'],
];

export default function FloorplanPage() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  const settings = usePublicSettings();
  const params = new URLSearchParams(window.location.search);

  const [rooms, setRooms] = useState([]);
  const [roomId, setRoomId] = useState(params.get('roomId') ? Number(params.get('roomId')) : null);
  const [sensors, setSensors] = useState([]);
  const [allSensors, setAllSensors] = useState([]);
  const [acUnits, setAcUnits] = useState([]);
  const [estimates, setEstimates] = useState({});
  const [heatmap, setHeatmap] = useState(null);
  const [tool, setTool] = useState(null);
  const [pickSensor, setPickSensor] = useState('');
  const [error, setError] = useState(null);
  const [mode, setMode] = useState('2d');
  const [no3d, setNo3d] = useState(false);

  const loadRooms = useCallback(
    () =>
      apiFetch('/api/rooms')
        .then((d) => {
          const list = d.rooms ?? [];
          setRooms(list);
          setRoomId((cur) => cur ?? list[0]?.id ?? null);
        })
        .catch(() => {}),
    [],
  );
  useEffect(() => {
    loadRooms();
  }, [loadRooms]);

  const loadSensors = useCallback(() => {
    if (roomId == null) return;
    apiFetch(`/api/readings/latest?roomId=${roomId}`).then((d) => setSensors(d.sensors ?? [])).catch(() => {});
    if (isAdmin) apiFetch('/api/sensors').then((d) => setAllSensors(d.sensors ?? [])).catch(() => {});
  }, [roomId, isAdmin]);

  const loadAcs = useCallback(() => {
    if (roomId == null) return;
    apiFetch(`/api/rooms/${roomId}/ac-units`).then((d) => setAcUnits((d.acUnits ?? []).filter((a) => a.active !== 0))).catch(() => {});
  }, [roomId]);

  const loadEstimates = useCallback(() => {
    if (roomId == null) return;
    apiFetch(`/api/rooms/${roomId}/estimates/latest`)
      .then((d) => setEstimates(Object.fromEntries((d.acUnits ?? []).map((a) => [a.acId, a]))))
      .catch(() => setEstimates({}));
    apiFetch(`/api/rooms/${roomId}/heatmap`).then(setHeatmap).catch(() => setHeatmap(null));
  }, [roomId]);

  useEffect(() => {
    loadSensors();
    loadAcs();
    loadEstimates();
  }, [loadSensors, loadAcs, loadEstimates]);

  useSocket('estimates:updated', (e) => {
    if (e.roomId === roomId) loadEstimates();
  });
  useSocket('reading:new', (r) => {
    setSensors((prev) =>
      prev.map((s) =>
        s.sensorId === r.sensorId
          ? {
              ...s,
              temp: r.temp,
              online: true,
              inRange: settings ? r.temp >= settings.temp_min && r.temp <= settings.temp_max : s.inRange,
            }
          : s,
      ),
    );
  });
  useFallbackPolling(() => {
    loadSensors();
    loadEstimates();
  });

  const room = rooms.find((r) => r.id === roomId);
  const acPins = useMemo(
    () => acUnits.map((a) => ({ ...a, est_temp: estimates[a.id]?.est_temp ?? null, confidence: estimates[a.id]?.confidence ?? null })),
    [acUnits, estimates],
  );
  const pickable = allSensors.filter((s) => s.room_id === roomId || s.state === 'unassigned');

  async function guarded(fn) {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function onPlace({ x_m, y_m }) {
    if (tool === 'place-sensor') {
      if (!pickSensor) {
        setError('เลือกเซนเซอร์ที่จะวางก่อน');
        return;
      }
      guarded(async () => {
        await apiFetch(`/api/sensors/${pickSensor}`, { method: 'PATCH', body: { roomId, x_m, y_m, state: 'active' } });
        setPickSensor('');
        loadSensors();
      });
    } else if (tool === 'place-ac') {
      const n = acUnits.map((a) => Number(/(\d+)$/.exec(a.code)?.[1] ?? 0)).reduce((m, v) => Math.max(m, v), 0) + 1;
      guarded(async () => {
        await apiFetch(`/api/rooms/${roomId}/ac-units`, { method: 'POST', body: { code: `AC-${n}`, x_m, y_m } });
        loadAcs();
      });
    }
  }

  function onMove({ kind, id, x_m, y_m }) {
    guarded(async () => {
      if (kind === 'sensor') await apiFetch(`/api/sensors/${id}`, { method: 'PATCH', body: { x_m, y_m } });
      else await apiFetch(`/api/ac-units/${id}`, { method: 'PATCH', body: { x_m, y_m } });
      loadSensors();
      loadAcs();
    });
  }

  async function uploadPlan(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    await guarded(async () => {
      const res = await fetch(`/api/rooms/${roomId}/plan2d`, { method: 'POST', body: fd, credentials: 'include' });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw Object.assign(new Error('upload'), { body });
      }
      await loadRooms();
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">ผังห้อง</h1>
        {rooms.length > 0 && (
          <select aria-label="เลือกห้อง" value={roomId ?? ''} onChange={(e) => setRoomId(Number(e.target.value))} className="rounded border px-2 py-1">
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </select>
        )}
        <div className="flex gap-1" role="group" aria-label="โหมดมุมมอง">
          {[['2d', '2D'], ['3d', '3D']].map(([id, text]) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              onClick={() => {
                setMode(id);
                if (id === '3d') setNo3d(false);
              }}
              className={`rounded border px-3 py-1 ${mode === id ? 'bg-sky-600 text-white' : 'bg-white'}`}
            >
              {text}
            </button>
          ))}
        </div>
      </div>
      {no3d && <p role="alert" className="rounded bg-amber-50 text-amber-800 p-3">เบราว์เซอร์นี้ไม่รองรับมุมมอง 3D</p>}

      {isAdmin && room && mode === '2d' && (
        <div className="bg-white rounded-xl shadow p-3 flex flex-wrap items-center gap-2" role="toolbar" aria-label="เครื่องมือแก้ไขผัง">
          {TOOLS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={tool === id}
              onClick={() => setTool((t) => (t === id ? null : id))}
              className={`rounded border px-3 py-1 ${tool === id ? 'bg-sky-600 text-white' : ''}`}
            >
              {label}
            </button>
          ))}
          {tool === 'place-sensor' && (
            <label className="text-sm flex items-center gap-1">เซนเซอร์ที่จะวาง
              <select value={pickSensor} onChange={(e) => setPickSensor(e.target.value)} className="rounded border px-2 py-1">
                <option value="">-- เลือก --</option>
                {pickable.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}{s.state === 'unassigned' ? ' (ยังไม่ผูก)' : ''}</option>
                ))}
              </select>
            </label>
          )}
          <label className="text-sm ml-auto">
            <span className="mr-1">อัปโหลดรูปผัง (PNG/JPG ≤ 10 MB)</span>
            <input type="file" accept="image/png,image/jpeg" onChange={uploadPlan} aria-label="อัปโหลดรูปผัง" />
          </label>
        </div>
      )}
      {error && <p role="alert" className="text-red-600">{error}</p>}

      {room && settings && (
        <section className="bg-white rounded-xl shadow p-3">
          {mode === '3d' ? (
            <Suspense fallback={<p className="text-slate-500">กำลังโหลดมุมมอง 3D...</p>}>
              <Plan3D
                room={room}
                acUnits={acPins}
                sensors={sensors}
                heatmap={heatmap}
                tMin={settings.temp_min}
                tMax={settings.temp_max}
                onUnsupported={() => {
                  setNo3d(true);
                  setMode('2d');
                }}
              />
            </Suspense>
          ) : (
          <Plan2D
            room={room}
            acUnits={acPins}
            sensors={sensors}
            heatmap={heatmap}
            tMin={settings.temp_min}
            tMax={settings.temp_max}
            planUrl={room.plan2d_path ? `/api/rooms/${room.id}/plan2d?v=${encodeURIComponent(room.plan2d_path)}` : null}
            editable={isAdmin && (tool === 'place-ac' || tool === 'place-sensor')}
            draggable={isAdmin && tool === 'move'}
            onPlace={onPlace}
            onMove={onMove}
          />
          )}
        </section>
      )}
    </div>
  );
}
