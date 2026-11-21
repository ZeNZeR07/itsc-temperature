import { useState } from 'react';
import { Link } from 'react-router-dom';
import SimBadge from '../components/SimBadge.jsx';
import { ESTIMATE_NOTE, formatTemp } from '../lib/format.js';
import { acEstimateText } from './acLabel.js';
import { round2 } from './coords.js';
import { validateAcFields } from './AcPlaceForm.jsx';
import { AC_KIND_OPTIONS, isWallAc, validateMountHeight } from './acKind.js';

/**
 * Side panel for the selected pin: name/code, exact x/y in metres, and the remove action.
 * Fields are applied to the draft on Enter or when leaving the field (one undo step per field).
 * The parent re-mounts it (key) when the pin's values change, so the inputs always show the draft values.
 */
export default function PinPanel({ kind, item, room, existingCodes = [], onUpdate, onDisable, onRemove, onClose }) {
  const [f, setF] = useState({
    code: item.code ?? '',
    name: item.name ?? '',
    x: String(item.x_m ?? ''),
    y: String(item.y_m ?? ''),
    height: String(item.mount_height_m ?? ''),
  });
  const [error, setError] = useState(null);
  const isAc = kind === 'ac';

  function commit(field) {
    setError(null);
    if (field === 'height') {
      const err = validateMountHeight(f.height, room);
      if (err) {
        setError(err);
        return;
      }
      const v = round2(Number(f.height));
      if (v !== item.mount_height_m) onUpdate({ mount_height_m: v });
      return;
    }
    if (field === 'x' || field === 'y') {
      const max = field === 'x' ? room.width_m : room.depth_m;
      const v = Number(f[field]);
      if (f[field].trim() === '' || !Number.isFinite(v) || v < 0 || v > max) {
        setError(`${field} ต้องเป็นตัวเลขระหว่าง 0 ถึง ${max} ม.`);
        return;
      }
      const key = field === 'x' ? 'x_m' : 'y_m';
      if (round2(v) !== item[key]) onUpdate({ [key]: round2(v) });
      return;
    }
    const err = validateAcFields({ code: f.code, name: f.name }, existingCodes, item.code);
    if (err) {
      setError(err);
      return;
    }
    const value = f[field].trim();
    if (value !== item[field]) onUpdate({ [field]: value });
  }

  const input = (field, labelText, props = {}) => (
    <label className="flex flex-col text-sm">
      <span>{labelText}</span>
      <input
        value={f[field]}
        onChange={(e) => setF((s) => ({ ...s, [field]: e.target.value }))}
        onBlur={() => commit(field)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit(field);
          }
        }}
        className="rounded border px-2 py-1"
        {...props}
      />
    </label>
  );

  return (
    <aside aria-label="รายละเอียดที่เลือก" className="w-full lg:w-72 shrink-0 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-start justify-between gap-2">
        <h2 className="font-semibold">
          {isAc ? `แอร์ ${item.code}` : item.name}
          {!isAc && <SimBadge sensor={item} className="ml-2 align-middle" />}
          {item.draft && <span className="ml-2 rounded border border-dashed border-fuchsia-500 px-1 text-xs font-normal text-fuchsia-700">ยังไม่บันทึก</span>}
        </h2>
        <button type="button" onClick={onClose} aria-label="ปิดรายละเอียด" className="rounded border px-2 text-sm">ปิด</button>
      </div>
      {isAc ? (
        <>
          {!item.draft && (
            <div className="text-sm">
              <p>
                อุณหภูมิที่แอร์ (ค่าประมาณ): <span data-testid="ac-estimate" className="font-medium">{acEstimateText(item)}</span>
              </p>
              <p className="text-xs text-slate-500">{ESTIMATE_NOTE}</p>
            </div>
          )}
          {input('code', 'รหัสแอร์', { maxLength: 16 })}
          {input('name', 'ชื่อแอร์', { maxLength: 64 })}
          <label className="flex flex-col text-sm">
            <span>ชนิด</span>
            <select value={item.kind ?? 'cassette'} onChange={(e) => onUpdate({ kind: e.target.value })} className="rounded border px-2 py-1">
              {AC_KIND_OPTIONS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
            </select>
          </label>
          {isWallAc(item) && input('height', 'ความสูงจากพื้น (ม.)', { type: 'number', step: '0.01', min: 0.3, max: room.height_m, inputMode: 'decimal' })}
          {isWallAc(item) && <p className="text-xs text-slate-500">แอร์ติดผนังลากได้เฉพาะตามผนัง (ระบบดึงเข้าผนังที่ใกล้ที่สุด)</p>}
        </>
      ) : (
        <>
          {item.temp !== undefined && <p className="text-sm">อุณหภูมิที่วัดได้: <span className="font-medium">{formatTemp(item.temp)}</span></p>}
          <p className="text-sm text-slate-600">
            ชื่อเซนเซอร์แก้ได้ที่ <Link to={`/admin/sensors/${item.sensorId}`} className="text-sky-700 underline">จัดการ &gt; เซนเซอร์</Link>
          </p>
        </>
      )}
      <div className="grid grid-cols-2 gap-2">
        {input('x', 'x (ม.)', { type: 'number', step: '0.01', min: 0, max: room.width_m, inputMode: 'decimal' })}
        {input('y', 'y (ม.)', { type: 'number', step: '0.01', min: 0, max: room.depth_m, inputMode: 'decimal' })}
      </div>
      <p className="text-xs text-slate-500">x นับจากขอบซ้าย, y นับจากขอบบนของผัง (ห้องกว้าง {room.width_m} × ลึก {room.depth_m} ม.)</p>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {isAc ? (
        <button type="button" onClick={onDisable} className="rounded border border-red-300 px-3 py-1 text-sm text-red-700">ปิดใช้งาน</button>
      ) : (
        <button type="button" onClick={onRemove} className="rounded border border-red-300 px-3 py-1 text-sm text-red-700">ย้ายออกจากผัง</button>
      )}
      <p className="text-xs text-slate-500">การแก้ไขทั้งหมดยังไม่ถูกบันทึกจนกว่าจะกด บันทึก</p>
    </aside>
  );
}
