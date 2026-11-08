import { useEffect, useRef, useState } from 'react';
import { AC_KIND_OPTIONS, DEFAULT_WALL_HEIGHT_M, validateMountHeight } from './acKind.js';

const metres = (v) => Number(v).toFixed(2);

export function validateAcFields({ code, name }, existingCodes, ownCode = null) {
  const c = code.trim();
  if (!c) return 'กรอกรหัสแอร์';
  if (c.length > 16) return 'รหัสแอร์ยาวได้ไม่เกิน 16 ตัวอักษร';
  const taken = existingCodes.some((x) => x.toLowerCase() === c.toLowerCase() && x.toLowerCase() !== ownCode?.toLowerCase());
  if (taken) return `รหัส ${c} มีอยู่แล้วในห้องนี้`;
  if (!name.trim()) return 'กรอกชื่อแอร์';
  if (name.trim().length > 64) return 'ชื่อแอร์ยาวได้ไม่เกิน 64 ตัวอักษร';
  return null;
}

/**
 * Small inline form shown after clicking where a new AC goes. Enter confirms; Esc is handled by the page
 * (it closes this form before leaving the tool).
 */
export default function AcPlaceForm({ position, room, defaults, existingCodes, onConfirm, onCancel }) {
  const [code, setCode] = useState(defaults.code);
  const [name, setName] = useState(defaults.name);
  const [kind, setKind] = useState('cassette');
  const [height, setHeight] = useState(String(DEFAULT_WALL_HEIGHT_M));
  const [error, setError] = useState(null);
  const codeRef = useRef(null);

  useEffect(() => {
    codeRef.current?.focus();
    codeRef.current?.select();
  }, []);

  function submit(e) {
    e.preventDefault();
    const err = validateAcFields({ code, name }, existingCodes);
    if (err) {
      setError(err);
      return;
    }
    if (kind === 'wall') {
      const heightErr = validateMountHeight(height, room ?? {});
      if (heightErr) {
        setError(heightErr);
        return;
      }
    }
    onConfirm({ code: code.trim(), name: name.trim(), kind, mount_height_m: kind === 'wall' ? Number(height) : null });
  }

  return (
    <form
      aria-label="เพิ่มแอร์ใหม่"
      onSubmit={submit}
      className="flex flex-wrap items-end gap-2 rounded border border-fuchsia-300 bg-fuchsia-50 px-3 py-2 text-sm"
    >
      <span className="font-medium text-fuchsia-900">
        แอร์ใหม่ที่ x {metres(position.x_m)} ม. · y {metres(position.y_m)} ม.
      </span>
      <label className="flex flex-col">
        <span>รหัสแอร์</span>
        <input ref={codeRef} value={code} onChange={(e) => setCode(e.target.value)} maxLength={16} className="w-28 rounded border px-2 py-1" />
      </label>
      <label className="flex flex-col">
        <span>ชื่อแอร์</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={64} className="w-40 rounded border px-2 py-1" />
      </label>
      <label className="flex flex-col">
        <span>ชนิด</span>
        <select value={kind} onChange={(e) => setKind(e.target.value)} className="rounded border px-2 py-1">
          {AC_KIND_OPTIONS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
        </select>
      </label>
      {kind === 'wall' && (
        <label className="flex flex-col">
          <span>ความสูงจากพื้น (ม.)</span>
          <input type="number" step="0.01" min="0.3" value={height} onChange={(e) => setHeight(e.target.value)} className="w-24 rounded border px-2 py-1" />
        </label>
      )}
      <button type="submit" className="rounded bg-fuchsia-700 px-3 py-1 text-white">เพิ่มแอร์</button>
      <button type="button" onClick={onCancel} className="rounded border px-3 py-1">ไม่เพิ่ม</button>
      <span className="text-xs text-slate-500">Enter = เพิ่ม · Esc = ไม่เพิ่ม</span>
      {kind === 'wall' && <p className="w-full text-xs text-slate-600">แอร์ติดผนังจะถูกวางชิดผนังที่ใกล้ที่สุด และหันเป่าลมเข้าห้อง</p>}
      {error && <p role="alert" className="w-full text-red-600">{error}</p>}
    </form>
  );
}
