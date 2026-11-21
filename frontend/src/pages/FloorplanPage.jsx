import { lazy, Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { apiFetch } from '../api.js';
import { useConfirm } from '../components/ConfirmDialog.jsx';
import { postRoomFile, uploadErrorMessage } from '../floorplan/assetUploads.js';
import { sortSensors } from '../lib/sensorOrder.js';
import { isSimulated } from '../lib/mac.js';
import { useAuth } from '../auth/AuthContext.jsx';
import AcDetailPanel from '../floorplan/AcDetailPanel.jsx';
import AcPlaceForm from '../floorplan/AcPlaceForm.jsx';
import { isWallAc, kindChangeFields, snapToWall } from '../floorplan/acKind.js';
import { ESC_HINT, toolHint, toolsFor } from '../floorplan/editorTools.js';
import {
  applyDraft, canRedo, canUndo, draftReducer, initialDraft, listChanges, nextAcDefaults, summarize,
} from '../floorplan/floorDraft.js';
import Legend from '../floorplan/Legend.jsx';
import PinCardList from '../floorplan/PinCardList.jsx';
import { buildPinCards } from '../floorplan/pinCards.js';
import PinPanel from '../floorplan/PinPanel.jsx';
import Plan2D from '../floorplan/Plan2D.jsx';
import RoomAssets from '../floorplan/RoomAssets.jsx';
import { failureMessage, saveChanges } from '../floorplan/saveDraft.js';
import { useUnsavedGuard } from '../floorplan/useUnsavedGuard.js';
import { useFallbackPolling, useSocket } from '../hooks/useSocket.js';
import { NARROW_QUERY, useMediaQuery } from '../hooks/useMediaQuery.js';
import { btnSecondary } from '../components/buttons.js';
import { usePublicSettings } from '../hooks/usePublicSettings.js';
import { roomNoDataReason } from '../lib/acReason.js';
import { pickRoomId } from '../lib/rooms.js';

// three.js is large: only load it when someone opens the 3D view.
const Plan3D = lazy(() => import('../floorplan/Plan3D.jsx'));

const metres = (v) => Number(v).toFixed(2);
const isTyping = (el) => el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

export default function FloorplanPage() {
  const { user } = useAuth();
  const settings = usePublicSettings();
  const narrow = useMediaQuery(NARROW_QUERY); // phone layout: cards under the plan, zoom controls, shorter labels
  const params = new URLSearchParams(window.location.search);

  const [rooms, setRooms] = useState([]);
  const [roomId, setRoomId] = useState(params.get('roomId') ? Number(params.get('roomId')) : null);
  const [sensors, setSensors] = useState([]);
  const [allSensors, setAllSensors] = useState([]);
  const [acUnits, setAcUnits] = useState([]);
  const [estimates, setEstimates] = useState({});
  const [heatmap, setHeatmap] = useState(null);
  // ?placeSensor=<id> (from ตั้งค่าศูนย์ "วางบนผังตอนนี้"): start in วางเซนเซอร์ with that sensor picked.
  // Tools are still only offered to admins (activeTool below), so the parameter does nothing for others.
  const [tool, setTool] = useState(() => (params.get('placeSensor') ? 'place-sensor' : null));
  const [pickSensor, setPickSensor] = useState(() => params.get('placeSensor') ?? '');
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [toast, setToast] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(null); // file upload / conversion in progress: null = idle, '' = busy, text = progress
  const [pointer, setPointer] = useState(null);
  const [mode, setMode] = useState('2d');
  const [no3d, setNo3d] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, dispatch] = useReducer(draftReducer, undefined, initialDraft);
  const [selected, setSelected] = useState(null);
  const panelRef = useRef(null);
  const scrollToPanel = useRef(false);
  const autoModel = useRef(null); // { roomId, fields } placement computed for the last uploaded model
  const [pendingAc, setPendingAc] = useState(null);
  const [confirm, confirmDialog] = useConfirm();
  // model files picked in this page but not saved yet: token -> { blob, name, bounds, url (blob:) }. The draft only holds the token.
  const [modelFiles, setModelFiles] = useState({});
  const fileSeq = useRef(0);

  const tools = toolsFor(user.role, mode);
  const isAdmin = toolsFor(user.role, '2d').length > 0;
  const activeTool = tools.some(([id]) => id === tool) ? tool : null;

  const loadRooms = useCallback(
    () =>
      apiFetch('/api/rooms')
        .then((d) => {
          const list = d.rooms ?? [];
          setRooms(list);
          setRoomId((cur) => pickRoomId(cur, list));
          return list;
        })
        .catch(() => []),
    [],
  );
  useEffect(() => {
    loadRooms();
  }, [loadRooms]);

  const loadSensors = useCallback(() => {
    if (roomId == null) return Promise.resolve();
    return Promise.all([
      apiFetch(`/api/readings/latest?roomId=${roomId}&includeDisabled=1`).then((d) => setSensors(sortSensors(d.sensors ?? []))).catch(() => {}),
      isAdmin ? apiFetch('/api/sensors').then((d) => setAllSensors(sortSensors(d.sensors ?? []))).catch(() => {}) : null,
    ]);
  }, [roomId, isAdmin]);

  const loadAcs = useCallback(() => {
    if (roomId == null) return Promise.resolve();
    return apiFetch(`/api/rooms/${roomId}/ac-units`).then((d) => setAcUnits((d.acUnits ?? []).filter((a) => a.active !== 0))).catch(() => {});
  }, [roomId]);

  const loadEstimates = useCallback(() => {
    if (roomId == null) return Promise.resolve();
    return Promise.all([
      apiFetch(`/api/rooms/${roomId}/estimates/latest`)
        .then((d) => setEstimates(Object.fromEntries((d.acUnits ?? []).map((a) => [a.acId, a]))))
        .catch(() => setEstimates({})),
      apiFetch(`/api/rooms/${roomId}/heatmap`).then(setHeatmap).catch(() => setHeatmap(null)),
    ]);
  }, [roomId]);

  useEffect(() => {
    loadSensors();
    loadAcs();
    loadEstimates();
  }, [loadSensors, loadAcs, loadEstimates]);

  // Live data only updates the server copy; the draft is applied on top, so it never moves a draft pin.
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

  // ---- draft -------------------------------------------------------------------------------------------
  const room = rooms.find((r) => r.id === roomId);
  const modelUrls = useMemo(() => Object.fromEntries(Object.entries(modelFiles).map(([id, f]) => [id, f.url])), [modelFiles]);
  const view = useMemo(() => applyDraft(draft.present, { acUnits, sensors, sensorInfo: allSensors, room, modelFiles: modelUrls }), [draft.present, acUnits, sensors, allSensors, room, modelUrls]);
  const changes = useMemo(() => listChanges(draft.present, roomId), [draft.present, roomId]);
  const dirty = changes.length > 0;
  const modelEntryNow = roomId == null ? null : draft.present.entries[`model:${roomId}`];
  const pendingModel = modelEntryNow?.file ? modelFiles[modelEntryNow.file.id] ?? null : null;
  useUnsavedGuard(isAdmin && dirty);
  const showEditor = !narrow || editorOpen || dirty || activeTool != null || pendingAc != null || busy !== null;

  const acPins = useMemo(
    () => view.acs.map((a) => ({
      ...a,
      est_temp: estimates[a.id]?.est_temp ?? null,
      confidence: estimates[a.id]?.confidence ?? null,
      enough: estimates[a.id]?.enough ?? null,
    })),
    [view.acs, estimates],
  );
  const activeCodes = view.acs.map((a) => a.code);
  // why the room shows no data at all (no sensors / all offline); null while at least one placed sensor is online
  const noDataReason = useMemo(() => roomNoDataReason(sensors), [sensors]);
  const cards = useMemo(
    () => (settings ? buildPinCards({ acUnits: acPins, sensors: view.sensors, tMin: settings.temp_min, tMax: settings.temp_max, noDataReason }) : []),
    [acPins, view.sensors, settings, noDataReason],
  );
  const pickable = allSensors.filter((s) => s.room_id === roomId || s.state === 'unassigned');

  // server copies, used as the "before" of an item the first time the draft touches it
  const baseAc = (id) => acUnits.find((a) => a.id === id);
  const baseSensor = (id) => {
    const info = allSensors.find((s) => s.id === id);
    const live = sensors.find((s) => s.sensorId === id);
    if (!info && !live) return undefined;
    return { id, name: info?.name ?? live?.name, simulated: isSimulated(info) || isSimulated(live), x_m: info?.x_m ?? live?.x_m ?? null, y_m: info?.y_m ?? live?.y_m ?? null, room_id: info?.room_id ?? roomId, state: info?.state ?? 'active' };
  };

  const selectedItem = selected
    ? selected.kind === 'ac'
      ? acPins.find((a) => a.id === selected.id)
      : view.sensors.find((s) => s.sensorId === selected.id && s.x_m != null)
    : null;

  const leaveTool = useCallback(() => {
    setTool(null);
    setPickSensor('');
    setPointer(null);
    setPendingAc(null);
  }, []);

  function clearMessages() {
    setError(null);
    setNotice(null);
    setToast(null);
  }

  function undo() {
    clearMessages();
    dispatch({ type: 'undo' });
  }
  function redo() {
    clearMessages();
    dispatch({ type: 'redo' });
  }

  // Esc: close the AC form first, then leave the tool, then drop the selection.
  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y: undo / redo (not while typing in a field, where the browser's own undo applies).
  const keyState = useRef({});
  keyState.current = { pendingAc, activeTool, selected, isAdmin };
  useEffect(() => {
    const onKey = (e) => {
      const k = keyState.current;
      if (e.key === 'Escape') {
        if (k.pendingAc) setPendingAc(null);
        else if (k.activeTool) leaveTool();
        else if (k.selected) setSelected(null);
        return;
      }
      if (!k.isAdmin || !(e.ctrlKey || e.metaKey) || isTyping(e.target)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [leaveTool]);

  function selectTool(id) {
    clearMessages();
    setPointer(null);
    setPendingAc(null);
    setSelected(null);
    setTool((t) => (t === id ? null : id));
  }

  function switchMode(id) {
    setMode(id);
    setPointer(null);
    if (id === '3d') setNo3d(false);
    // keep the tool if the other view has it too, otherwise leave it
    if (!toolsFor(user.role, id).some(([t]) => t === tool)) setTool(null);
  }

  async function switchRoom(id) {
    if (id === roomId) return;
    if (dirty && !(await confirm({
      title: `เปลี่ยนห้อง? การแก้ไข ${changes.length} รายการที่ยังไม่บันทึกจะหายไป`,
      items: changes.map((c) => c.label),
      confirmLabel: 'เปลี่ยนห้องโดยไม่บันทึก',
      cancelLabel: 'กลับไปแก้ต่อ',
    }))) return;
    dispatch({ type: 'reset' });
    setSelected(null);
    setPendingAc(null);
    setPointer(null);
    clearMessages();
    setSensors([]);
    setAcUnits([]);
    setRoomId(id);
  }

  const draftText = (what, { x_m, y_m }) => `${what} ที่ x ${metres(x_m)} ม., y ${metres(y_m)} ม. แล้ว (ยังไม่บันทึก)`;

  function onPlace({ x_m, y_m }) {
    clearMessages();
    if (activeTool === 'place-sensor') {
      if (!pickSensor) {
        setError('เลือกเซนเซอร์ที่จะวางก่อน');
        return;
      }
      const sensor = allSensors.find((s) => String(s.id) === String(pickSensor));
      if (!sensor) return;
      dispatch({ type: 'placeSensor', sensor, roomId, x_m, y_m });
      setPickSensor('');
      setNotice(draftText(`วาง ${sensor.name}`, { x_m, y_m }));
    } else if (activeTool === 'place-ac') {
      setPendingAc({ x_m, y_m });
    }
  }

  function confirmAc({ code, name, kind = 'cassette', mount_height_m = null }) {
    const p = pendingAc;
    // a wall AC is put on the nearest wall, facing into the room
    const at = kind === 'wall' ? snapToWall(room, p.x_m, p.y_m) : p;
    const extra = kind === 'wall' ? { kind, facing_deg: at.facing_deg, mount_height_m } : {};
    dispatch({ type: 'placeAc', code, name, x_m: at.x_m, y_m: at.y_m, ...extra });
    setPendingAc(null);
    setNotice(draftText(`เพิ่มแอร์ ${code}`, at));
  }

  function onMove({ kind, id, x_m, y_m, facing_deg }) {
    clearMessages();
    const wallFields = kind === 'ac' && isWallAc(view.acs.find((a) => a.id === id)) ? snapToWall(room, x_m, y_m) : null;
    dispatch(wallFields
      ? { type: 'move', kind, id, x_m: wallFields.x_m, y_m: wallFields.y_m, facing_deg: wallFields.facing_deg, current: baseAc(id) }
      : { type: 'move', kind, id, x_m, y_m, ...(facing_deg !== undefined && { facing_deg }), current: kind === 'ac' ? baseAc(id) : baseSensor(id) });
  }

  // Everyone can open an AC (read-only stats; admins also get the position editor); sensor details are admin-only.
  function onSelect(pin) {
    if (!isAdmin && pin.kind !== 'ac') return;
    setSelected(pin);
  }

  // a card sits below the legend, but the detail panel opens above it: bring the panel into view after a card tap
  function onCardSelect(pin) {
    if (!isAdmin && pin.kind !== 'ac') return;
    scrollToPanel.current = true;
    setSelected(pin);
  }
  useEffect(() => {
    if (!scrollToPanel.current || !selected || !panelRef.current) return;
    scrollToPanel.current = false;
    panelRef.current.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [selected]);

  function updateSelected(fields) {
    const { kind, id } = selected;
    clearMessages();
    if (kind === 'ac') {
      let next = fields;
      if (fields.kind !== undefined) next = kindChangeFields(room, selectedItem, fields.kind);
      else if (isWallAc(selectedItem) && (fields.x_m !== undefined || fields.y_m !== undefined)) {
        // typed x / y of a wall AC: put it on the nearest wall again
        const { wall, ...at } = snapToWall(room, fields.x_m ?? selectedItem.x_m, fields.y_m ?? selectedItem.y_m);
        next = { ...fields, ...at };
      }
      dispatch({ type: 'updateFields', kind, id, fields: next, current: baseAc(id) });
    }
    else dispatch({ type: 'move', kind, id, x_m: fields.x_m ?? selectedItem.x_m, y_m: fields.y_m ?? selectedItem.y_m, current: baseSensor(id) });
  }

  function removeSelected() {
    const { kind, id } = selected;
    clearMessages();
    if (kind === 'ac') dispatch({ type: 'disableAc', id, current: baseAc(id) });
    else dispatch({ type: 'removeSensorFromPlan', id, current: baseSensor(id) });
    setSelected(null);
  }

  async function resetDraft() {
    if (!dirty) return;
    if (!(await confirm({ title: `ยกเลิกการแก้ไขทั้งหมด ${changes.length} รายการ?`, message: 'ผังจะกลับไปเหมือนที่บันทึกไว้ล่าสุด', items: changes.map((c) => c.label), confirmLabel: 'ยกเลิกการแก้ไข', cancelLabel: 'กลับไปแก้ต่อ' }))) return;
    clearMessages();
    dispatch({ type: 'reset' });
    setSelected(null);
    setPendingAc(null);
  }

  async function saveDraft() {
    if (!dirty || saving) return;
    const summary = summarize(changes);
    if (!(await confirm({ title: `บันทึก ${changes.length} รายการลงระบบ?`, items: changes.map((c) => c.label), confirmLabel: 'บันทึก', tone: 'primary' }))) return;
    clearMessages();
    setSaving(true);
    const result = await saveChanges(changes, sendChange);
    // reload first, then drop the saved items from the draft, so pins do not flash back to old positions
    await Promise.all([loadSensors(), loadAcs(), loadEstimates(), loadRooms()]);
    dispatch({ type: 'committed', keys: result.saved.map((c) => c.key) });
    setSaving(false);
    if (result.ok) {
      setSelected(null);
      setToast(`บันทึกการเปลี่ยนแปลงแล้ว: ${summary}`);
    } else {
      setError(failureMessage(result));
    }
  }

  // JSON changes go through apiFetch; a picked model goes up as multipart: the file AND its alignment in ONE request
  async function sendChange(url, opts) {
    if (opts.fileId === undefined) return apiFetch(url, opts);
    const f = modelFiles[opts.fileId];
    if (!f) throw Object.assign(new Error('no_file'), { thai: 'ไม่พบไฟล์โมเดลที่เลือกไว้ — เลือกไฟล์อีกครั้ง' });
    const fields = Object.fromEntries(Object.entries(opts.body).map(([k, v]) => [k.replace(/^model3d_/, ''), v]));
    try {
      return await postRoomFile(roomId, 'model3d', f.blob, f.name, fields);
    } catch (err) {
      throw Object.assign(err, { thai: uploadErrorMessage('model3d', err) });
    }
  }

  // free the browser copies of picked model files once the draft is empty again (saved, cancelled or undone: no redo can reach them)
  useEffect(() => {
    if (Object.keys(draft.present.entries).length === 0 && draft.future.length === 0 && Object.keys(modelFiles).length > 0) {
      for (const f of Object.values(modelFiles)) if (f.url) URL.revokeObjectURL(f.url);
      setModelFiles({});
    }
  }, [draft, modelFiles]);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  // alignment of the uploaded 3D model: a draft edit like any other (saved with บันทึก)
  function onModelChange(fields) {
    clearMessages();
    dispatch({ type: 'setModel', roomId, fields, current: room });
  }
  // true only when the admin changed the alignment away from what the system computed right after the upload
  function modelEdited() {
    const e = draft.present.entries[`model:${roomId}`];
    if (!e) return false;
    const auto = autoModel.current?.roomId === roomId ? autoModel.current.fields : null;
    if (!auto) return true;
    return Object.keys(auto).some((k) => e.cur?.[k] !== auto[k]);
  }
  // a picked model replaces the old one in the draft (one undo step); the file itself stays here until บันทึก
  function onModelPick({ blob, name, bounds }, fields) {
    fileSeq.current += 1;
    const id = fileSeq.current;
    const url = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : undefined;
    setModelFiles((m) => ({ ...m, [id]: { id, blob, name, bounds, url } }));
    autoModel.current = { roomId, fields };
    dispatch({ type: 'replaceModel', roomId, fields, current: room, file: { id, name } });
  }
  function onModelDiscard() {
    clearMessages();
    dispatch({ type: 'dropModel', roomId });
  }
  const onModelGone = () => dispatch({ type: 'dropModel', roomId });

  const hint = toolHint(activeTool, mode, { hasPick: !!pickSensor });
  const inEditor = tools.length > 0 && !!room && showEditor;
  // result / error line: inside the editor card (a reserved line, so it appearing never moves the plan), else above the plan
  const resultLine = error
    ? { role: 'alert', cls: 'text-red-600', text: error }
    : (saving || busy !== null || notice) && !toast
      ? { role: 'status', cls: 'text-green-700', text: busy ? busy : busy === '' || saving ? 'กำลังบันทึก...' : notice }
      : null;
  const messages = resultLine && <p role={resultLine.role} className={resultLine.cls}>{resultLine.text}</p>;
  const placedIds = new Set(view.sensors.filter((s) => s.x_m != null).map((s) => s.sensorId));
  const showGrid = isAdmin && !!room && (!!activeTool || !!selectedItem || !!pendingAc || !room.plan2d_path);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">ผังห้อง</h1>
        {rooms.length > 0 && (
          <select aria-label="เลือกศูนย์" value={roomId ?? ''} onChange={(e) => switchRoom(Number(e.target.value))} className="max-w-full min-w-0 rounded border px-2 py-1">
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

      {/* phone: the editor (tools, draft buttons, upload) would push the plan below the fold, so it stays folded until asked */}
      {tools.length > 0 && room && !showEditor && (
        <button type="button" aria-expanded="false" onClick={() => setEditorOpen(true)} className={btnSecondary}>แก้ไขผัง</button>
      )}
      {tools.length > 0 && room && showEditor && (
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
              <label className="text-sm flex max-w-full flex-wrap items-center gap-1">เซนเซอร์ที่จะวาง
                <select value={pickSensor} onChange={(e) => setPickSensor(e.target.value)} className="min-w-0 max-w-full rounded border px-2 py-1">
                  <option value="">-- เลือก --</option>
                  {pickable.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}{isSimulated(s) ? ' (จำลอง)' : ''}
                      {s.state === 'unassigned' && !placedIds.has(s.id) ? ' (ยังไม่ผูก)' : placedIds.has(s.id) ? ' (วางแล้ว)' : ' (ยังไม่วาง)'}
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
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2" role="group" aria-label="ฉบับร่างการแก้ไข">
            <button type="button" onClick={undo} disabled={!canUndo(draft)} title="Ctrl+Z" className="rounded border px-3 py-1 disabled:opacity-40">
              ย้อนกลับ
            </button>
            <button type="button" onClick={redo} disabled={!canRedo(draft)} title="Ctrl+Shift+Z หรือ Ctrl+Y" className="rounded border px-3 py-1 disabled:opacity-40">
              ทำซ้ำ
            </button>
            <button type="button" onClick={resetDraft} disabled={!dirty} title={dirty ? undefined : 'ยังไม่มีการแก้ไข'} className="rounded border px-3 py-1 text-red-700 disabled:opacity-40">
              ยกเลิกการแก้ไขทั้งหมด
            </button>
            <button
              type="button"
              onClick={saveDraft}
              disabled={!dirty || saving}
              title={dirty ? undefined : 'ยังไม่มีการแก้ไข'}
              className="rounded bg-green-700 px-4 py-1 font-medium text-white disabled:bg-slate-300"
            >
              บันทึก
            </button>
            <span className={`text-sm ${dirty ? 'font-medium text-fuchsia-800' : 'text-slate-500'}`}>
              {dirty ? `มีการเปลี่ยนแปลง ${changes.length} รายการที่ยังไม่บันทึก` : 'ไม่มีการเปลี่ยนแปลงที่ยังไม่บันทึก'}
            </span>
          </div>

          <RoomAssets
            room={room}
            viewRoom={view.room}
            mode={mode}
            disabled={saving || busy !== null}
            setBusy={setBusy}
            clearMessages={clearMessages}
            onError={setError}
            onNotice={setNotice}
            reloadRooms={loadRooms}
            confirm={confirm}
            onModelChange={onModelChange}
            onModelPick={onModelPick}
            onModelDiscard={onModelDiscard}
            onModelGone={onModelGone}
            hasUnsavedModel={modelEdited()}
            pendingModel={pendingModel}
          />

          {pendingAc && (
            <AcPlaceForm
              key={`${pendingAc.x_m},${pendingAc.y_m}`}
              position={pendingAc}
              room={room}
              defaults={nextAcDefaults(view.acs)}
              existingCodes={activeCodes}
              onConfirm={confirmAc}
              onCancel={() => setPendingAc(null)}
            />
          )}

          {/* ONE fixed-height bar for the hint, the result message and the pointer readout, so none of them moves the plan:
              one line on a desktop (the message sits after the hint; Esc hint dropped to make room), 4-5 lines on a phone */}
          <div
            data-testid="status-bar"
            className={`flex h-28 flex-col justify-start gap-0.5 overflow-hidden rounded px-3 py-1.5 text-sm sm:h-11 sm:justify-center ${hint ? 'bg-sky-50 text-sky-900' : 'text-slate-500'}`}
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
              {hint && <span className="font-medium">{hint}</span>}
              {hint && !messages && <span className="hidden text-sky-700 sm:inline">{ESC_HINT}</span>}
              {messages ? (
                <span className="font-medium">{messages}</span>
              ) : (
                !hint && <p>เลือกเครื่องมือเพื่อแก้ไขผัง หรือคลิกที่หมุดแอร์/เซนเซอร์เพื่อดูและแก้ตำแหน่งแบบตัวเลข · การแก้ไขจะยังไม่ถูกบันทึกจนกว่าจะกด บันทึก</p>
              )}
              {hint && pointer && (
                <span data-testid="pointer-readout" className="font-mono sm:ml-auto">
                  x {metres(pointer.x_m)} ม. · y {metres(pointer.y_m)} ม.
                </span>
              )}
            </div>
          </div>
        </div>
      )}
      {confirmDialog}
      {!inEditor && messages}
      {toast && (
        <div role="status" data-testid="toast" className="fixed bottom-4 right-4 z-50 rounded-lg bg-green-700 px-4 py-3 text-white shadow-lg">
          {toast}
        </div>
      )}

      {isAdmin && room && mode === '2d' && !room.plan2d_path && (
        <p role="note" className="rounded border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
          ห้องนี้ยังไม่มีรูปผัง: อัปโหลดรูปผัง (PNG/JPG) ที่ “ตั้งค่ารูปผัง” ด้านบน หรือใช้เครื่องมือ <b>วางแอร์</b> คลิกวางบนตารางได้เลย
          (ตาราง 1 ช่อง = 1 เมตร, ไม้บรรทัดด้านบน/ซ้ายเป็นเมตร) แล้วกด <b>บันทึก</b>
        </p>
      )}

      {room && settings && (
        <section className="bg-white rounded-xl shadow p-3 space-y-2">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
            <div className="min-w-0 flex-1">
              {mode === '3d' ? (
                <Suspense fallback={<p className="text-slate-500">กำลังโหลดมุมมอง 3D...</p>}>
                  <Plan3D
                    room={view.room}
                    acUnits={acPins}
                    sensors={view.sensors}
                    heatmap={heatmap}
                    tMin={settings.temp_min}
                    tMax={settings.temp_max}
                    tool={activeTool}
                    onPlace={onPlace}
                    onMove={onMove}
                    onPointer={setPointer}
                    selectable
                    compact={narrow}
                    noDataReason={noDataReason}
                    selected={selectedItem ? selected : null}
                    onSelect={onSelect}
                    marker={pendingAc}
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
                  sensors={view.sensors}
                  heatmap={heatmap}
                  tMin={settings.temp_min}
                  tMax={settings.temp_max}
                  planUrl={room.plan2d_path ? `/api/rooms/${room.id}/plan2d?v=${encodeURIComponent(room.plan2d_path)}` : null}
                  editable={activeTool === 'place-ac' || activeTool === 'place-sensor'}
                  draggable={activeTool === 'move'}
                  onPlace={onPlace}
                  onMove={onMove}
                  onPointer={setPointer}
                  onSelect={onSelect}
                  noDataReason={noDataReason}
                  selected={selectedItem ? selected : null}
                  showGrid={showGrid}
                  marker={pendingAc}
                  compact={narrow}
                />
              )}
            </div>
            {(isAdmin || (selectedItem && selected.kind === 'ac')) && selectedItem && (
              <div ref={panelRef} className="w-full lg:w-72 shrink-0 space-y-3">
                {isAdmin && (
                  <PinPanel
                    key={`${selected.kind}:${selected.id}:${selectedItem.x_m}:${selectedItem.y_m}:${selectedItem.code ?? ''}:${selectedItem.name}:${selectedItem.kind ?? ''}:${selectedItem.mount_height_m ?? ''}`}
                    kind={selected.kind}
                    item={selectedItem}
                    room={room}
                    existingCodes={activeCodes}
                    onUpdate={updateSelected}
                    onDisable={removeSelected}
                    onRemove={removeSelected}
                    onClose={() => setSelected(null)}
                  />
                )}
                {selected.kind === 'ac' && !selectedItem.draft && (
                  <AcDetailPanel
                    ac={selectedItem}
                    refreshKey={selectedItem.est_temp}
                    onClose={isAdmin ? undefined : () => setSelected(null)}
                  />
                )}
              </div>
            )}
          </div>
          <Legend tMin={settings.temp_min} tMax={settings.temp_max} />
          {narrow && (
            <PinCardList
              cards={cards}
              selectableKinds={isAdmin ? ['ac', 'sensor'] : ['ac']}
              selected={selectedItem ? selected : null}
              onSelect={onCardSelect}
            />
          )}
        </section>
      )}
    </div>
  );
}
