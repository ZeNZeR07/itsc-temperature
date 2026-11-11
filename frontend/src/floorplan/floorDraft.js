// Floor-plan editing draft (pure, framework-free). Nothing is written to the server while editing: every
// place / move / edit / disable is recorded here as an edit on top of the server data, with undo/redo.
// listChanges() turns the draft into the API requests that "บันทึก" sends, one request per touched item.
//
// present.entries: { [key]: entry } in the order items were first touched (keys are 'ac:<id>' / 'sensor:<id>').
//   AC entry:     { kind: 'ac', id, isNew, orig: {code, name, x_m, y_m, kind, facing_deg, mount_height_m} | null, cur: {same + disabled} }
//                 (`kind` of the AC: 'cassette' | 'wall' — display only; facing/height are null for a cassette)
//   sensor entry: { kind: 'sensor', id, name, orig: {x_m, y_m, room_id, state}, cur: {x_m, y_m, place, roomId} }
//   model entry:  { kind: 'model', id: roomId, orig: {scale, rotation_y, offset_x, offset_y, offset_z}, cur: {same},
//                   file?: { id, name } }
//                 (alignment of the room's uploaded 3D model; saved with PATCH /api/rooms/:id. `file` = a model file the
//                 admin picked that has NOT been uploaded: it goes up with บันทึก, in one request together with the alignment.
//                 The file itself lives outside the reducer; `id` is its token.)
// New ACs get a temporary id 'new-<n>' until they are saved.

const HISTORY_MAX = 100;
const AC_FIELDS = ['code', 'name', 'x_m', 'y_m', 'kind', 'facing_deg', 'mount_height_m'];
const WALL_FIELDS = ['kind', 'facing_deg', 'mount_height_m'];
// wall units change these when they are dragged along / between walls, so that is still a "move"
const MOVE_FIELDS = ['x_m', 'y_m', 'facing_deg'];
const acKindFields = (a) => ({ kind: a.kind ?? 'cassette', facing_deg: a.facing_deg ?? null, mount_height_m: a.mount_height_m ?? null });

export const initialDraft = () => ({ past: [], present: { entries: {}, seq: 0 }, future: [] });
export const canUndo = (d) => d.past.length > 0;
export const canRedo = (d) => d.future.length > 0;

const keyOf = (kind, id) => `${kind}:${id}`;

function acEntry(entries, id, current) {
  const existing = entries[keyOf('ac', id)];
  if (existing) return existing;
  if (!current) return null;
  const orig = { code: current.code, name: current.name ?? current.code, x_m: current.x_m, y_m: current.y_m, ...acKindFields(current) };
  return { kind: 'ac', id, isNew: false, orig, cur: { ...orig, disabled: false } };
}

function sensorEntry(entries, id, current) {
  const existing = entries[keyOf('sensor', id)];
  if (existing) return existing;
  if (!current) return null;
  const orig = { x_m: current.x_m ?? null, y_m: current.y_m ?? null, room_id: current.room_id ?? null, state: current.state ?? null };
  return { kind: 'sensor', id, name: current.name, orig, cur: { x_m: orig.x_m, y_m: orig.y_m, place: false, roomId: orig.room_id } };
}

const MODEL_FIELDS = ['scale', 'rotation_y', 'offset_x', 'offset_y', 'offset_z'];
const MODEL_DEFAULTS = { scale: 1, rotation_y: 0, offset_x: 0, offset_y: 0, offset_z: 0 };
export const modelValuesOf = (room) => Object.fromEntries(MODEL_FIELDS.map((f) => [f, room?.[`model3d_${f}`] ?? MODEL_DEFAULTS[f]]));

function modelEntry(entries, roomId, current) {
  const existing = entries[keyOf('model', roomId)];
  if (existing) return existing;
  if (!current) return null;
  const orig = modelValuesOf(current);
  return { kind: 'model', id: roomId, orig, cur: { ...orig } };
}

function acDiff(e) {
  if (e.isNew) return e.cur.disabled ? null : 'create';
  if (e.cur.disabled) return 'disable';
  const changed = AC_FIELDS.filter((f) => e.cur[f] !== e.orig[f]);
  if (!changed.length) return null;
  return changed.every((f) => MOVE_FIELDS.includes(f)) ? 'move' : 'edit';
}

function sensorDiff(e) {
  const { cur, orig } = e;
  const samePos = cur.x_m === orig.x_m && cur.y_m === orig.y_m;
  if (cur.x_m == null) return orig.x_m == null ? null : 'unplace';
  if (cur.place && (orig.room_id !== cur.roomId || orig.state !== 'active' || orig.x_m == null)) return 'place';
  return samePos ? null : 'move';
}

const modelDiff = (e) => (e.file ? 'upload' : MODEL_FIELDS.some((f) => e.cur[f] !== e.orig[f]) ? 'align' : null);
const diffOf = (e) => (e.kind === 'ac' ? acDiff(e) : e.kind === 'model' ? modelDiff(e) : sensorDiff(e));

// Drops entries that no longer differ from the server, so "moved back" means "no change".
function prune(entries) {
  return Object.fromEntries(Object.entries(entries).filter(([, e]) => diffOf(e) != null));
}

function edit(present, action) {
  const entries = { ...present.entries };
  let { seq } = present;
  const put = (e) => {
    entries[keyOf(e.kind, e.id)] = e;
  };
  switch (action.type) {
    case 'placeAc': {
      seq += 1;
      const { code, name, x_m, y_m } = action;
      put({ kind: 'ac', id: `new-${seq}`, isNew: true, orig: null, cur: { code, name, x_m, y_m, ...acKindFields(action), disabled: false } });
      break;
    }
    case 'placeSensor': {
      const e = sensorEntry(entries, action.sensor.id, action.sensor);
      put({ ...e, cur: { x_m: action.x_m, y_m: action.y_m, place: true, roomId: action.roomId } });
      break;
    }
    case 'move':
    case 'updateFields': {
      const fields = action.type === 'move'
        ? { x_m: action.x_m, y_m: action.y_m, ...(action.facing_deg !== undefined && { facing_deg: action.facing_deg }) }
        : action.fields;
      const e = action.kind === 'ac' ? acEntry(entries, action.id, action.current) : sensorEntry(entries, action.id, action.current);
      if (!e) return present;
      const allowed = action.kind === 'ac' ? AC_FIELDS : ['x_m', 'y_m'];
      const picked = Object.fromEntries(Object.entries(fields).filter(([k]) => allowed.includes(k)));
      put({ ...e, cur: { ...e.cur, ...picked } });
      break;
    }
    case 'setModel': {
      const e = modelEntry(entries, action.roomId, action.current);
      if (!e) return present;
      const picked = Object.fromEntries(Object.entries(action.fields).filter(([k]) => MODEL_FIELDS.includes(k)));
      put({ ...e, cur: { ...e.cur, ...picked } });
      break;
    }
    case 'dropModel':
      delete entries[keyOf('model', action.roomId)];
      break;
    case 'replaceModel': {
      // a new upload: forget the old model's unsaved alignment and start from the computed placement, in ONE history step
      delete entries[keyOf('model', action.roomId)];
      const e = modelEntry(entries, action.roomId, action.current);
      if (e) {
        const picked = Object.fromEntries(Object.entries(action.fields).filter(([k]) => MODEL_FIELDS.includes(k)));
        put({ ...e, cur: { ...e.cur, ...picked }, ...(action.file && { file: { id: action.file.id, name: action.file.name } }) });
      }
      break;
    }
    case 'disableAc': {
      const e = acEntry(entries, action.id, action.current);
      if (!e) return present;
      if (e.isNew) delete entries[keyOf('ac', action.id)];
      else put({ ...e, cur: { ...e.cur, disabled: true } });
      break;
    }
    case 'removeSensorFromPlan': {
      const e = sensorEntry(entries, action.id, action.current);
      if (!e) return present;
      put({ ...e, cur: { ...e.cur, x_m: null, y_m: null, place: false } });
      break;
    }
    default:
      return present;
  }
  const next = { entries: prune(entries), seq };
  return JSON.stringify(next.entries) === JSON.stringify(present.entries) ? present : next;
}

export function draftReducer(state, action) {
  switch (action.type) {
    case 'undo':
      if (!state.past.length) return state;
      return { past: state.past.slice(0, -1), present: state.past[state.past.length - 1], future: [state.present, ...state.future] };
    case 'redo':
      if (!state.future.length) return state;
      return { past: [...state.past, state.present], present: state.future[0], future: state.future.slice(1) };
    case 'reset':
      return initialDraft();
    case 'committed': {
      // saved items are now server data: drop them; history is cleared because saved steps cannot be undone
      const entries = { ...state.present.entries };
      for (const k of action.keys) delete entries[k];
      return { past: [], present: { ...state.present, entries }, future: [] };
    }
    default: {
      const present = edit(state.present, action);
      if (present === state.present) return state;
      return { past: [...state.past, state.present].slice(-HISTORY_MAX), present, future: [] };
    }
  }
}

/** The plan as it looks with the draft applied. Pins changed by the draft get `draft: true`. */
export function applyDraft(present, { acUnits = [], sensors = [], sensorInfo = [], room, modelFiles = {} }) {
  const { entries } = present;
  const m = room ? entries[keyOf('model', room.id)] : null;
  // a picked-but-unsaved model file is shown from the browser's copy (`modelFiles[token]` = a blob: url)
  const outRoom = m
    ? {
      ...room,
      ...Object.fromEntries(MODEL_FIELDS.map((f) => [`model3d_${f}`, m.cur[f]])),
      ...(m.file && { model3d_path: `draft:${m.file.id}`, model3d_url: modelFiles[m.file.id] }),
    }
    : room;
  const acs = [];
  for (const a of acUnits) {
    const e = entries[keyOf('ac', a.id)];
    if (!e) acs.push({ ...a, draft: false });
    else if (!e.cur.disabled) {
      const { disabled, ...cur } = e.cur;
      acs.push({ ...a, ...cur, draft: true });
    }
  }
  for (const e of Object.values(entries)) {
    if (e.kind === 'ac' && e.isNew && !e.cur.disabled) {
      const { disabled, ...cur } = e.cur;
      acs.push({ id: e.id, ...cur, active: 1, est_temp: null, confidence: null, draft: true });
    }
  }

  const seen = new Set();
  const out = sensors.map((s) => {
    seen.add(s.sensorId);
    const e = entries[keyOf('sensor', s.sensorId)];
    return e ? { ...s, x_m: e.cur.x_m, y_m: e.cur.y_m, draft: true } : { ...s, draft: false };
  });
  for (const e of Object.values(entries)) {
    if (e.kind !== 'sensor' || seen.has(e.id)) continue;
    const info = sensorInfo.find((s) => s.id === e.id);
    out.push({ sensorId: e.id, name: info?.name ?? e.name, x_m: e.cur.x_m, y_m: e.cur.y_m, temp: null, online: true, inRange: null, draft: true });
  }
  return { acs, sensors: out, room: outRoom };
}

const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k]]));

/** The API requests that save the draft, in the order the items were first edited. */
export function listChanges(present, roomId) {
  const out = [];
  for (const [key, e] of Object.entries(present.entries)) {
    const op = diffOf(e);
    if (!op) continue;
    if (e.kind === 'model') {
      if (op === 'upload') {
        // the file and its alignment travel in ONE request, so the server never holds a model without its placement
        const body = Object.fromEntries(MODEL_FIELDS.map((f) => [`model3d_${f}`, e.cur[f]]));
        out.push({ key, kind: 'model', op, label: `อัปโหลดโมเดล 3D ${e.file.name} พร้อมตำแหน่ง`, method: 'POST', url: `/api/rooms/${e.id}/model3d`, fileId: e.file.id, fileName: e.file.name, body });
        continue;
      }
      const body = Object.fromEntries(MODEL_FIELDS.filter((f) => e.cur[f] !== e.orig[f]).map((f) => [`model3d_${f}`, e.cur[f]]));
      out.push({ key, kind: 'model', op, label: 'ปรับตำแหน่งโมเดล 3D', method: 'PATCH', url: `/api/rooms/${e.id}`, body });
    } else if (e.kind === 'ac') {
      const code = e.cur.code;
      if (op === 'create') {
        out.push({ key, kind: 'ac', op, label: `เพิ่มแอร์ ${code}`, method: 'POST', url: `/api/rooms/${roomId}/ac-units`, body: pick(e.cur, e.cur.kind === 'wall' ? AC_FIELDS : AC_FIELDS.filter((f) => !WALL_FIELDS.includes(f))) });
      } else if (op === 'disable') {
        out.push({ key, kind: 'ac', op, label: `ปิดใช้งานแอร์ ${e.orig.code}`, method: 'DELETE', url: `/api/ac-units/${e.id}` });
      } else {
        const body = Object.fromEntries(AC_FIELDS.filter((f) => e.cur[f] !== e.orig[f]).map((f) => [f, e.cur[f]]));
        const label = op === 'move' ? `ย้ายแอร์ ${code}` : `แก้ไขแอร์ ${e.orig.code}`;
        out.push({ key, kind: 'ac', op, label, method: 'PATCH', url: `/api/ac-units/${e.id}`, body });
      }
    } else {
      const url = `/api/sensors/${e.id}`;
      if (op === 'place') {
        out.push({ key, kind: 'sensor', op, label: `วางเซนเซอร์ ${e.name}`, method: 'PATCH', url, body: { roomId: e.cur.roomId, x_m: e.cur.x_m, y_m: e.cur.y_m, state: 'active' } });
      } else if (op === 'unplace') {
        out.push({ key, kind: 'sensor', op, label: `เอาเซนเซอร์ ${e.name} ออกจากผัง`, method: 'PATCH', url, body: { x_m: null, y_m: null } });
      } else {
        out.push({ key, kind: 'sensor', op, label: `ย้ายเซนเซอร์ ${e.name}`, method: 'PATCH', url, body: { x_m: e.cur.x_m, y_m: e.cur.y_m } });
      }
    }
  }
  return out;
}

const SUMMARY = [
  ['ac', 'create', 'เพิ่มแอร์'],
  ['ac', 'move', 'ย้ายแอร์'],
  ['ac', 'edit', 'แก้ไขแอร์'],
  ['ac', 'disable', 'ปิดใช้งานแอร์'],
  ['sensor', 'place', 'วางเซนเซอร์'],
  ['sensor', 'move', 'ย้ายเซนเซอร์'],
  ['sensor', 'unplace', 'เอาเซนเซอร์ออกจากผัง'],
  ['model', 'upload', 'อัปโหลดโมเดล 3D'],
  ['model', 'align', 'ปรับตำแหน่งโมเดล 3D'],
];

/** "เพิ่มแอร์ 1, ย้ายเซนเซอร์ 2" */
export function summarize(changes) {
  return SUMMARY.map(([kind, op, text]) => [text, changes.filter((c) => c.kind === kind && c.op === op).length])
    .filter(([, n]) => n > 0)
    .map(([text, n]) => `${text} ${n}`)
    .join(', ');
}

/** Default code/name for the next AC: one more than the highest number used by any AC code (AC-n / แอร์ n). */
export function nextAcDefaults(acs) {
  const n = acs.map((a) => Number(/(\d+)$/.exec(a.code ?? '')?.[1] ?? 0)).reduce((m, v) => Math.max(m, v), 0) + 1;
  return { code: `AC-${n}`, name: `แอร์ ${n}` };
}
