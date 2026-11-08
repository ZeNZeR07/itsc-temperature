// Admin controls for the room's files: 2D plan image (upload / delete) and the 3D model (upload .glb or a
// three.js .html converted in this browser, delete, and the alignment fields that feed the draft).
import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api.js';
import {
  KINDS, checkModelFile, checkPlanFile, isHtmlModel, postRoomFile, uploadErrorMessage,
} from './assetUploads.js';
import { modelValuesOf } from './floorDraft.js';
import { modelOffsetFor, validModelValue } from './modelAlign.js';

export const CONVERTING_TEXT = 'กำลังแปลงโมเดล 3D…';
const DELETE_PLAN_CONFIRM = 'ลบรูปผังนี้? ตำแหน่งแอร์/เซนเซอร์ยังอยู่';
const DELETE_MODEL_CONFIRM = 'ลบโมเดล 3D นี้? ห้องจะกลับไปใช้ฉากพื้นฐาน';

export const REPLACE_MODEL_CONFIRM = 'โมเดลเดิมมีการปรับตำแหน่งที่ยังไม่บันทึก — อัปโหลดโมเดลใหม่จะทิ้งค่าที่ปรับไว้นั้น ทำต่อหรือไม่?';
export const REALIGN_LABEL = 'จัดให้อยู่มุม 0,0 อีกครั้ง';

const FIELDS = [
  ['scale', 'ขนาด', 0.1],
  ['rotation_y', 'หมุน (องศา)', 5],
  ['offset_x', 'เลื่อน X (ม.)', 0.1],
  ['offset_z', 'เลื่อน Y (ม.)', 0.1],
  ['offset_y', 'ยก/ลดความสูง (ม.)', 0.1],
];

// A number box that keeps what is being typed ("1.", "-") and only reports complete, acceptable numbers.
function NumberField({ field, label, value, step, onChange }) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText((t) => (t.trim() !== '' && Number(t) === value ? t : String(value)));
  }, [value]);
  const bad = text.trim() === '' || !validModelValue(field, Number(text));
  return (
    <label className="text-sm flex items-center gap-1">{label}
      <input
        type="number"
        step={step}
        value={text}
        aria-invalid={bad}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() !== '' && validModelValue(field, n)) onChange(n);
        }}
        className={`w-24 rounded border px-2 py-1 ${bad ? 'border-red-500' : ''}`}
      />
    </label>
  );
}

export default function RoomAssets({
  room, viewRoom, mode, disabled, setBusy, clearMessages, onError, onNotice, reloadRooms, onModelChange, onModelFresh, onModelGone, hasUnsavedModel,
}) {
  const boundsRef = useRef(null); // { path, bounds } of the model uploaded in this page, so re-aligning needs no download

  async function run(kind, task, progress = 'กำลังอัปโหลด…') {
    clearMessages();
    setBusy(progress);
    try {
      await task();
    } catch (err) {
      onError(uploadErrorMessage(kind, err));
    } finally {
      setBusy(null);
    }
  }

  function refuse(message) {
    clearMessages();
    onError(message);
  }

  function uploadPlan(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const bad = checkPlanFile(file);
    if (bad) return refuse(bad);
    return run('plan2d', async () => {
      await postRoomFile(room.id, 'plan2d', file, file.name);
      await reloadRooms();
      onNotice('อัปโหลดรูปผังแล้ว');
    });
  }

  async function deletePlan() {
    if (!window.confirm(DELETE_PLAN_CONFIRM)) return;
    await run('plan2d', async () => {
      await apiFetch(`/api/rooms/${room.id}/plan2d`, { method: 'DELETE' });
      await reloadRooms();
      onNotice('ลบรูปผังแล้ว');
    }, 'กำลังลบ…');
  }

  function uploadModel(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const bad = checkModelFile(file);
    if (bad) return refuse(bad);
    if (hasUnsavedModel && !window.confirm(REPLACE_MODEL_CONFIRM)) return undefined;
    return run('model3d', async () => {
      // three.js is only loaded here, when someone actually uploads a model
      const conv = await import('./htmlToGlb.js');
      let blob = file;
      let name = file.name;
      let bounds;
      if (isHtmlModel(file)) {
        setBusy(CONVERTING_TEXT);
        const out = await conv.convertHtmlToGlb(await file.text());
        if (out.glb.byteLength > KINDS.model3d.maxBytes) throw Object.assign(new Error('too_large'), { body: { error: 'file_too_large' } });
        blob = new Blob([out.glb], { type: 'model/gltf-binary' });
        name = `${file.name.replace(/\.[^.]*$/, '') || 'model'}.glb`;
        bounds = out.bounds;
      } else {
        bounds = await conv.glbBounds(await file.arrayBuffer());
      }
      setBusy('กำลังอัปโหลดโมเดล 3D…');
      await postRoomFile(room.id, 'model3d', blob, name);
      const fresh = (await reloadRooms()).find((r) => r.id === room.id);
      boundsRef.current = { path: fresh?.model3d_path, bounds };
      // the new model starts at scale 1 / rotation 0, so that is what its offsets are computed for
      onModelFresh(fresh, { scale: 1, rotation_y: 0, ...modelOffsetFor(bounds, { scale: 1, rotation_y: 0 }) });
      onNotice('อัปโหลดโมเดล 3D แล้ว');
    });
  }

  async function deleteModel() {
    if (!window.confirm(DELETE_MODEL_CONFIRM)) return;
    await run('model3d', async () => {
      await apiFetch(`/api/rooms/${room.id}/model3d`, { method: 'DELETE' });
      onModelGone();
      await reloadRooms();
      onNotice('ลบโมเดล 3D แล้ว');
    }, 'กำลังลบ…');
  }

  // Puts the model's min x/z corner back at 0,0 and its lowest point on the floor for the CURRENT scale and rotation (a draft edit).
  function realign() {
    return run('model3d', async () => {
      let bounds = boundsRef.current?.path === room.model3d_path ? boundsRef.current.bounds : undefined;
      if (bounds === undefined) {
        const conv = await import('./htmlToGlb.js');
        const r = await fetch(`/api/rooms/${room.id}/model3d?v=${encodeURIComponent(room.model3d_path)}`, { credentials: 'same-origin' });
        if (!r.ok) throw Object.assign(new Error('download'), { thai: 'โหลดไฟล์โมเดลไม่สำเร็จ' });
        bounds = await conv.glbBounds(await r.arrayBuffer());
        boundsRef.current = { path: room.model3d_path, bounds };
      }
      if (!bounds) throw Object.assign(new Error('bounds'), { thai: 'อ่านขนาดโมเดลไม่ได้ จึงจัดตำแหน่งให้อัตโนมัติไม่ได้' });
      onModelChange(modelOffsetFor(bounds, { scale: values.scale, rotation_y: values.rotation_y }));
      onNotice('จัดโมเดลให้อยู่มุม 0,0 แล้ว (ยังไม่บันทึก — กด บันทึก เพื่อใช้จริง)');
    }, 'กำลังอ่านขนาดโมเดล…');
  }

  const values = modelValuesOf(viewRoom);
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2" role="group" aria-label="ไฟล์ผังและโมเดล">
      {mode === '2d' && (
        <>
          <label className="text-sm">
            <span className="mr-1">อัปโหลดรูปผัง (PNG/JPG ≤ 10 MB)</span>
            <input type="file" accept="image/png,image/jpeg" disabled={disabled} onChange={uploadPlan} aria-label="อัปโหลดรูปผัง" />
          </label>
          {room.plan2d_path && (
            <button type="button" disabled={disabled} onClick={deletePlan} className="rounded border px-3 py-1 text-red-700 disabled:opacity-40">
              ลบรูปผัง
            </button>
          )}
        </>
      )}
      {mode === '3d' && (
        <>
          <label className="text-sm">
            <span className="mr-1">อัปโหลดโมเดล 3D (.html three.js / .glb ≤ 30 MB)</span>
            <input type="file" accept=".html,.htm,.glb" disabled={disabled} onChange={uploadModel} aria-label="อัปโหลดโมเดล 3D" />
          </label>
          {room.model3d_path && (
            <button type="button" disabled={disabled} onClick={deleteModel} className="rounded border px-3 py-1 text-red-700 disabled:opacity-40">
              ลบโมเดล 3D
            </button>
          )}
          {!room.model3d_path && (
            <span className="text-xs text-slate-500">ไฟล์ .html จะถูกแปลงเป็น .glb ในเบราว์เซอร์นี้ (ต้องต่ออินเทอร์เน็ต เพราะไฟล์มักโหลด three.js จาก CDN)</span>
          )}
          {room.model3d_path && (
            <fieldset className="flex w-full flex-wrap items-center gap-3 rounded border border-slate-200 px-3 py-2" aria-label="ปรับตำแหน่งโมเดล 3D">
              <legend className="px-1 text-sm text-slate-500">ปรับตำแหน่งโมเดล 3D (เห็นผลทันที แล้วกด บันทึก)</legend>
              {FIELDS.map(([field, label, step]) => (
                <NumberField key={field} field={field} label={label} value={values[field]} step={step} onChange={(v) => onModelChange({ [field]: v })} />
              ))}
              <button type="button" disabled={disabled} onClick={realign} className="rounded border px-3 py-1 text-sm disabled:opacity-40"
                title="คำนวณเลื่อน X, Y และความสูงใหม่ตามขนาดและการหมุนตอนนี้">{REALIGN_LABEL}</button>
            </fieldset>
          )}
        </>
      )}
    </div>
  );
}
