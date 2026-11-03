import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { ESC_HINT, toolHint, toolsFor } from '../floorplan/editorTools.js';
import Legend from '../floorplan/Legend.jsx';
import Plan2D from '../floorplan/Plan2D.jsx';
import { useFallbackPolling, useSocket } from '../hooks/useSocket.js';
import { usePublicSettings } from '../hooks/usePublicSettings.js';
import { errorMessage } from '../lib/errors.js';

// three.js is large: only load it when someone opens the 3D view.
const Plan3D = lazy(() => import('../floorplan/Plan3D.jsx'));

const metres = (v) => Number(v).toFixed(2);

export default function FloorplanPage() {
  const { user } = useAuth();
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
  const [notice, setNotice] = useState(null);
  const [saving, setSaving] = useState(false);
  const [pointer, setPointer] = useState(null);
  const [mode, setMode] = useState('2d');
  const [no3d, setNo3d] = useState(false);

  const tools = toolsFor(user.role, mode);
  const isAdmin = toolsFor(user.role, '2d').length > 0;
  const activeTool = tools.some(([id]) => id === tool) ? tool : null;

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

  const leaveTool = useCallback(() => {
    setTool(null);
    setPickSensor('');
    setPointer(null);
  }, []);

  // Esc leaves the current tool.
  useEffect(() => {
    if (!activeTool) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') leaveTool();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeTool, leaveTool]);

  const room = rooms.find((r) => r.id === roomId);
  const acPins = useMemo(
    () => acUnits.map((a) => ({ ...a, est_temp: estimates[a.id]?.est_temp ?? null, confidence: estimates[a.id]?.confidence ?? null })),
    [acUnits, estimates],
  );
  const pickable = allSensors.filter((s) => s.room_id === roomId || s.state === 'unassigned');

  function selectTool(id) {
    setError(null);
    setNotice(null);
    setPointer(null);
    setTool((t) => (t === id ? null : id));
  }

  function switchMode(id) {
    setMode(id);
    setPointer(null);
    if (id === '3d') setNo3d(false);
    // keep the tool if the other view has it too (e.g. เลื่อน), otherwise leave it
    if (!toolsFor(user.role, id).some(([t]) => t === tool)) setTool(null);
  }

  async function save(fn, done) {
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      await fn();
      setNotice(done);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const savedText = (name, { x_m, y_m }) => `บันทึกตำแหน่ง ${name} แล้ว (x ${metres(x_m)} ม., y ${metres(y_m)} ม.)`;

  function onPlace({ x_m, y_m }) {
    if (activeTool === 'place-sensor') {
      if (!pickSensor) {
        setNotice(null);
        setError('เลือกเซนเซอร์ที่จะวางก่อน');
        return;
      }
      const name = allSensors.find((s) => String(s.id) === String(pickSensor))?.name ?? `เซนเซอร์ #${pickSensor}`;
      save(async () => {
        await apiFetch(`/api/sensors/${pickSensor}`, { method: 'PATCH', body: { roomId, x_m, y_m, state: 'active' } });
        setPickSensor('');
        loadSensors();
      }, savedText(name, { x_m, y_m }));
    } else if (activeTool === 'place-ac') {
      const n = acUnits.map((a) => Number(/(\d+)$/.exec(a.code)?.[1] ?? 0)).reduce((m, v) => Math.max(m, v), 0) + 1;
      save(async () => {
        await apiFetch(`/api/rooms/${roomId}/ac-units`, { method: 'POST', body: { code: `AC-${n}`, x_m, y_m } });
        loadAcs();
      }, savedText(`AC-${n}`, { x_m, y_m }));
    }
  }

  function onMove({ kind, id, x_m, y_m }) {
    // show the new spot straight away; the reload below corrects it if the save fails
    const name =
      kind === 'sensor'
        ? sensors.find((s) => s.sensorId === id)?.name ?? `เซนเซอร์ #${id}`
        : acUnits.find((a) => a.id === id)?.code ?? `แอร์ #${id}`;
    if (kind === 'sensor') setSensors((prev) => prev.map((s) => (s.sensorId === id ? { ...s, x_m, y_m } : s)));
    else setAcUnits((prev) => prev.map((a) => (a.id === id ? { ...a, x_m, y_m } : a)));
    save(async () => {
      try {
        if (kind === 'sensor') await apiFetch(`/api/sensors/${id}`, { method: 'PATCH', body: { x_m, y_m } });
        else await apiFetch(`/api/ac-units/${id}`, { method: 'PATCH', body: { x_m, y_m } });
      } finally {
        loadSensors();
        loadAcs();
      }
    }, savedText(name, { x_m, y_m }));
  }

  async function uploadPlan(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    await save(async () => {
      const res = await fetch(`/api/rooms/${roomId}/plan2d`, { method: 'POST', body: fd, credentials: 'include' });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw Object.assign(new Error('upload'), { body });
      }
      await loadRooms();
    }, 'อัปโหลดรูปผังแล้ว');
  }

  const hint = toolHint(activeTool, mode, { hasPick: !!pickSensor });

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
              onClick={() => switchMode(id)}
              className={`rounded border px-3 py-1 ${mode === id ? 'bg-sky-600 text-white' : 'bg-white'}`}
            >
              {text}
            </button>
          ))}
        </div>
      </div>
      {no3d && <p role="alert" className="rounded bg-amber-50 text-amber-800 p-3">เบราว์เซอร์นี้ไม่รองรับมุมมอง 3D</p>}

      {tools.length > 0 && room && (
        <div className="bg-white rounded-xl shadow p-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="เครื่องมือแก้ไขผัง">
            <span className="text-sm text-slate-500">แก้ไขผัง ({mode === '3d' ? '3D' : '2D'}):</span>
            {tools.map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={activeTool === id}
                onClick={() => selectTool(id)}
                className={`rounded border px-3 py-1 ${activeTool === id ? 'bg-sky-600 text-white' : ''}`}
              >
                {label}
              </button>
            ))}
            {activeTool === 'place-sensor' && (
              <label className="text-sm flex items-center gap-1">เซนเซอร์ที่จะวาง
                <select value={pickSensor} onChange={(e) => setPickSensor(e.target.value)} className="rounded border px-2 py-1">
                  <option value="">-- เลือก --</option>
                  {pickable.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {s.state === 'unassigned' ? ' (ยังไม่ผูก)' : s.x_m != null ? ' (วางแล้ว)' : ' (ยังไม่วาง)'}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {activeTool && (
              <button type="button" onClick={leaveTool} className="rounded border px-3 py-1 text-slate-700">
                ยกเลิก
              </button>
            )}
            {mode === '2d' && (
              <label className="text-sm ml-auto">
                <span className="mr-1">อัปโหลดรูปผัง (PNG/JPG ≤ 10 MB)</span>
                <input type="file" accept="image/png,image/jpeg" onChange={uploadPlan} aria-label="อัปโหลดรูปผัง" />
              </label>
            )}
          </div>
          {hint ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded bg-sky-50 px-3 py-2 text-sm text-sky-900">
              <span className="font-medium">{hint}</span>
              <span className="text-sky-700">{ESC_HINT}</span>
              {pointer && (
                <span data-testid="pointer-readout" className="ml-auto font-mono">
                  x {metres(pointer.x_m)} ม. · y {metres(pointer.y_m)} ม.
                </span>
              )}
            </div>
          ) : (
            <p className="text-sm text-slate-500">
              เลือกเครื่องมือเพื่อแก้ไขผัง{mode === '3d' ? ' (วางแอร์และอัปโหลดรูปผังได้ในมุมมอง 2D)' : ''}
            </p>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {(saving || notice) && !error && (
        <p role="status" className="text-green-700">{saving ? 'กำลังบันทึก...' : notice}</p>
      )}

      {room && settings && (
        <section className="bg-white rounded-xl shadow p-3 space-y-2">
          {mode === '3d' ? (
            <Suspense fallback={<p className="text-slate-500">กำลังโหลดมุมมอง 3D...</p>}>
              <Plan3D
                room={room}
                acUnits={acPins}
                sensors={sensors}
                heatmap={heatmap}
                tMin={settings.temp_min}
                tMax={settings.temp_max}
                tool={activeTool}
                onPlace={onPlace}
                onMove={onMove}
                onPointer={setPointer}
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
              editable={activeTool === 'place-ac' || activeTool === 'place-sensor'}
              draggable={activeTool === 'move'}
              onPlace={onPlace}
              onMove={onMove}
              onPointer={setPointer}
            />
          )}
          <Legend tMin={settings.temp_min} tMax={settings.temp_max} />
        </section>
      )}
    </div>
  );
}
