// Admin controls for the room's files: 2D plan image (upload / delete) and the 3D model (pick a .glb or a
// three.js .html converted in this browser, delete, and the alignment fields that feed the draft).
// A picked model is only a DRAFT (project rule: nothing is written before บันทึก): the file stays in the browser and
// goes up with its alignment, in one request, when the admin saves. The panels are folded ("ตั้งค่าโมเดล ▸") so the
// plan/3D view starts higher on a short screen.
import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api.js';
import { btnRow } from '../components/buttons.js';
import FilePickButton from '../components/FilePickButton.jsx';
import {
  KINDS, checkModelFile, checkPlanFile, isHtmlModel, postRoomFile, uploadErrorMessage,
} from './assetUploads.js';
import { modelValuesOf } from './floorDraft.js';
import { modelOffsetFor, validModelValue } from './modelAlign.js';

export const CONVERTING_TEXT = 'กำลังแปลงโมเดล 3D…';
export const CONVERTED_NOTICE = 'แปลงไฟล์แล้ว — กด บันทึก เพื่อใช้โมเดลนี้';
export const PICKED_NOTICE = 'เลือกไฟล์โมเดลแล้ว — กด บันทึก เพื่อใช้โมเดลนี้';
export const DELETE_PLAN_CONFIRM = { title: 'ลบรูปผังนี้?', message: 'ตำแหน่งแอร์/เซนเซอร์ยังอยู่ แต่กู้รูปคืนไม่ได้ (ต้องอัปโหลดใหม่)', confirmLabel: 'ลบรูปผัง' };
export const DELETE_MODEL_CONFIRM = { title: 'ลบโมเดล 3D นี้?', message: 'ห้องจะกลับไปใช้ฉากพื้นฐาน และกู้โมเดลคืนไม่ได้ (ต้องอัปโหลดใหม่)', confirmLabel: 'ลบโมเดล 3D' };
export const REPLACE_MODEL_CONFIRM = { title: 'เปลี่ยนโมเดล 3D?', message: 'โมเดลเดิมมีการปรับตำแหน่งที่ยังไม่บันทึก — เลือกโมเดลใหม่จะทิ้งค่าที่ปรับไว้นั้น', confirmLabel: 'เปลี่ยนโมเดล', tone: 'primary' };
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
  room, viewRoom, mode, disabled, setBusy, clearMessages, onError, onNotice, reloadRooms, confirm,
  onModelChange, onModelPick, onModelDiscard, onModelGone, hasUnsavedModel, pendingModel,
}) {
  const boundsRef = useRef(null); // { path, bounds } of the saved model, read once so re-aligning needs no repeated download
  const [open, setOpen] = useState(false);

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
    if (!(await confirm(DELETE_PLAN_CONFIRM))) return;
    await run('plan2d', async () => {
      await apiFetch(`/api/rooms/${room.id}/plan2d`, { method: 'DELETE' });
      await reloadRooms();
      onNotice('ลบรูปผังแล้ว');
    }, 'กำลังลบ…');
  }

  async function pickModel(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return undefined;
    const bad = checkModelFile(file);
    if (bad) return refuse(bad);
    if (hasUnsavedModel && !(await confirm(REPLACE_MODEL_CONFIRM))) return undefined;
    return run('model3d', async () => {
      // three.js is only loaded here, when someone actually picks a model
      const conv = await import('./htmlToGlb.js');
      let blob = file;
      let name = file.name;
      let bounds;
      const html = isHtmlModel(file);
      if (html) {
        setBusy(CONVERTING_TEXT);
        const out = await conv.convertHtmlToGlb(await file.text());
        if (out.glb.byteLength > KINDS.model3d.maxBytes) throw Object.assign(new Error('too_large'), { body: { error: 'file_too_large' } });
        blob = new Blob([out.glb], { type: 'model/gltf-binary' });
        name = `${file.name.replace(/\.[^.]*$/, '') || 'model'}.glb`;
        bounds = out.bounds;
      } else {
        bounds = await conv.glbBounds(await file.arrayBuffer());
      }
      // nothing is sent: the file waits in the browser as part of the draft. A new model starts at scale 1 / rotation 0,
      // so that is what its offsets are computed for.
      onModelPick({ blob, name, bounds }, { scale: 1, rotation_y: 0, ...modelOffsetFor(bounds, { scale: 1, rotation_y: 0 }) });
      setOpen(true);
      onNotice(html ? CONVERTED_NOTICE : PICKED_NOTICE);
    }, 'กำลังอ่านไฟล์โมเดล…');
  }

  async function deleteModel() {
    if (!(await confirm(DELETE_MODEL_CONFIRM))) return;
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
      let bounds = pendingModel ? pendingModel.bounds : boundsRef.current?.path === room.model3d_path ? boundsRef.current.bounds : undefined;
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
  const hasModel = !!viewRoom.model3d_path;
  const title = mode === '3d' ? 'ตั้งค่าโมเดล' : 'ตั้งค่ารูปผัง';
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="border-t border-slate-100 pt-2">
      <summary className="cursor-pointer select-none list-none text-sm font-medium text-slate-700 [&::-webkit-details-marker]:hidden">
        {title} <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        {mode === '3d' && pendingModel && <span className="ml-2 font-normal text-fuchsia-800">· มีโมเดลใหม่ที่ยังไม่บันทึก</span>}
      </summary>
      <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label="ไฟล์ผังและโมเดล">
        {mode === '2d' && (
          <>
            <FilePickButton label="อัปโหลดรูปผัง" caption="อัปโหลดรูปผัง (PNG/JPG ≤ 10 MB)" accept="image/png,image/jpeg" disabled={disabled} onChange={uploadPlan}
              emptyText={room.plan2d_path ? 'มีรูปผังที่บันทึกไว้แล้ว' : undefined} />
            {room.plan2d_path && (
              <button type="button" disabled={disabled} onClick={deletePlan} className={`${btnRow} text-red-700`}>
                ลบรูปผัง
              </button>
            )}
          </>
        )}
        {mode === '3d' && (
          <>
            <FilePickButton label="เลือกโมเดล 3D" caption="เลือกโมเดล 3D (.html three.js / .glb ≤ 30 MB)" accept=".html,.htm,.glb" disabled={disabled} onChange={pickModel}
              fileName={pendingModel ? pendingModel.name : null} emptyText={hasModel ? 'มีโมเดลที่บันทึกไว้แล้ว' : undefined} />
            {pendingModel && (
              <button type="button" disabled={disabled} onClick={onModelDiscard} className={btnRow}>
                ยกเลิกโมเดลที่เลือก
              </button>
            )}
            {!pendingModel && room.model3d_path && (
              <button type="button" disabled={disabled} onClick={deleteModel} className={`${btnRow} text-red-700`}>
                ลบโมเดล 3D
              </button>
            )}
            {!hasModel && (
              <span className="text-xs text-slate-500">ไฟล์ .html จะถูกแปลงเป็น .glb ในเบราว์เซอร์นี้ (ต้องต่ออินเทอร์เน็ต เพราะไฟล์มักโหลด three.js จาก CDN) · ไฟล์ขึ้นเซิร์ฟเวอร์เมื่อกด บันทึก</span>
            )}
            {hasModel && (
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
    </details>
  );
}
