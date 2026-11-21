import { useState } from 'react';
import { apiFetch } from '../../../api.js';
import { errorMessage } from '../../../lib/errors.js';
import { WEEKDAYS, toRows, fromRows, validateRows, copyToOpenDays, summarizeHours } from '../../../lib/hours.js';
import { btnPrimary, btnSecondary } from '../../../components/buttons.js';
import { NARROW_QUERY, useMediaQuery } from '../../../hooks/useMediaQuery.js';
import { toast } from '../../../components/Toast.jsx';
import { useCanEdit } from '../../../auth/useCanEdit.js';

const timeClass = 'rounded-md border border-slate-300 bg-white px-2 py-1 disabled:bg-slate-100 disabled:text-slate-400 aria-[invalid=true]:border-red-500';

// 24-hour time picker (a native <input type="time"> shows 08:00 AM or mm/dd in the browser's own locale; the page is Thai, 24 h).
// Every 15 minutes (`step` changes that); a value outside that grid (saved earlier) is kept as an extra option.
const timesEvery = (step) => Array.from({ length: Math.floor(1440 / step) }, (_, i) => `${String(Math.floor((i * step) / 60)).padStart(2, '0')}:${String((i * step) % 60).padStart(2, '0')}`);
const TIMES = timesEvery(15);
export function TimeSelect({ value, step = 15, ...rest }) {
  const grid = step === 15 ? TIMES : timesEvery(step);
  const options = value && !grid.includes(value) ? [...grid, value].sort() : grid;
  return (
    <select value={value} {...rest}>
      {options.map((t) => <option key={t} value={t}>{t}</option>)}
    </select>
  );
}

// 7-row weekly table (Monday..Sunday): เปิด/ปิด switch + open/close time per day. Controlled: rows + onChange.
export const CLOSED_DAY_HINT = 'ติ๊ก ‘เปิด’ เพื่อกำหนดเวลา';

export function HoursTable({ rows, onChange, errors = {}, idPrefix = 'hours', readOnly = false }) {
  const update = (weekday, patch) => onChange(rows.map((r) => (r.weekday === weekday ? { ...r, ...patch } : r)));
  const openCount = rows.filter((r) => r.open).length;
  const firstOpen = rows.find((r) => r.open);

  if (readOnly) {
    // viewers/staff: plain text, not greyed-out form controls that look editable
    return (
      <div className="space-y-2">
        <table className="data-table table-stack" aria-label="เวลาเปิด-ปิดแต่ละวัน">
          <thead><tr><th>วัน</th><th>เวลาทำการ</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const day = WEEKDAYS.find((d) => d.weekday === r.weekday).name;
              return (
                <tr key={r.weekday} data-testid={`hours-row-${r.weekday}`} className={r.open ? undefined : 'text-slate-500'}>
                  <td data-label="วัน" className="font-medium text-slate-800">{day}</td>
                  <td data-label="เวลาทำการ">{r.open ? `${r.open_time}–${r.close_time}` : 'ปิด'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <HoursNote />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <table className="data-table table-stack" aria-label="เวลาเปิด-ปิดแต่ละวัน">
        <thead>
          <tr><th>วัน</th><th>เปิดทำการ</th><th>เวลาเปิด</th><th>เวลาปิด</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const day = WEEKDAYS.find((d) => d.weekday === r.weekday).name;
            const err = errors[r.weekday];
            const errId = err ? `${idPrefix}-${r.weekday}-err` : undefined;
            return (
              <tr key={r.weekday} data-testid={`hours-row-${r.weekday}`} className={r.open ? undefined : 'text-slate-500'}>
                <td data-label="วัน" className="font-medium text-slate-800">{day}</td>
                <td data-label="เปิดทำการ">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label={`เปิดทำการวัน${day}`}
                      checked={r.open}
                      disabled={readOnly}
                      onChange={(e) => update(r.weekday, { open: e.target.checked })}
                    />
                    <span>{r.open ? 'เปิด' : 'ปิด'}</span>
                  </label>
                </td>
                <td data-label="เวลาเปิด">
                  <TimeSelect
                    aria-label={`เวลาเปิดวัน${day}`}
                    value={r.open_time}
                    disabled={!r.open || readOnly}
                    title={r.open ? undefined : CLOSED_DAY_HINT}
                    onChange={(e) => update(r.weekday, { open_time: e.target.value })}
                    aria-invalid={err ? 'true' : undefined}
                    aria-describedby={errId}
                    className={timeClass}
                  />
                </td>
                <td data-label="เวลาปิด">
                  <TimeSelect
                    aria-label={`เวลาปิดวัน${day}`}
                    value={r.close_time}
                    disabled={!r.open || readOnly}
                    title={r.open ? undefined : CLOSED_DAY_HINT}
                    onChange={(e) => update(r.weekday, { close_time: e.target.value })}
                    aria-invalid={err ? 'true' : undefined}
                    aria-describedby={errId}
                    className={timeClass}
                  />
                  {err && <p id={errId} className="mt-1 text-xs font-medium text-red-600">{err}</p>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {firstOpen && openCount > 1 && (
        <button
          type="button"
          onClick={() => onChange(copyToOpenDays(rows, firstOpen.weekday))}
          className={`${btnSecondary} text-sm`}
        >
          {`ใช้เวลาของวัน${WEEKDAYS.find((d) => d.weekday === firstOpen.weekday).name}กับทุกวันทำการ`}
        </button>
      )}
      {openCount < rows.length && openCount > 0 && <p className="text-xs text-slate-500">วันที่ปิดไม่มีเวลาเปิด-ปิด · {CLOSED_DAY_HINT}</p>}
      {openCount === 0 && (
        <p className="text-xs font-medium text-amber-800">ศูนย์ปิดทุกวัน — กฎแจ้งเตือนแอร์ที่ใช้เวลาเปิดทำการจะไม่ทำงาน · {CLOSED_DAY_HINT}</p>
      )}
      <HoursNote />
    </div>
  );
}

function HoursNote() {
  return (
    <div className="text-xs text-slate-500 space-y-1">
      <p>เวลาตามเวลาไทย ช่วงเวลาต้องจบภายในวันเดียวกัน · ไม่ตั้งเวลา = นับ 24&nbsp;ชม.</p>
      <ul className="list-disc pl-4 space-y-0.5">
        <li>กฎ “อุณหภูมินอกเกณฑ์” และ “โซนแอร์ร้อนกว่าโซนอื่น” ตรวจเฉพาะช่วงเปิดทำการ</li>
        <li>กฎ “ห้องเย็นช้าหลังเปิดแอร์” นับเวลาจากเวลาเปิดของแต่ละวัน</li>
        <li>ความครบถ้วนของข้อมูลและ % ในเกณฑ์ นับเฉพาะเวลาเปิด</li>
      </ul>
    </div>
  );
}

// Weekly hours of an existing centre with its own save button (PUT /api/rooms/:id/hours).
export default function HoursEditor({ room, onSaved }) {
  const [rows, setRows] = useState(() => toRows(room.hours));
  const [saved, setSaved] = useState(() => JSON.stringify(fromRows(toRows(room.hours))));
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(fromRows(rows)) !== saved;
  const canEdit = useCanEdit();
  const mobile = useMediaQuery(NARROW_QUERY);
  const [expanded, setExpanded] = useState(false);

  function change(next) {
    setRows(next);
    if (Object.keys(errors).length) setErrors(validateRows(next));
  }

  async function save(e) {
    e.preventDefault();
    setError(null);
    const errs = validateRows(rows);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const out = await apiFetch(`/api/rooms/${room.id}/hours`, { method: 'PUT', body: { hours: fromRows(rows) } });
      const hours = out?.room?.hours ?? fromRows(rows);
      setRows(toRows(hours));
      setSaved(JSON.stringify(hours));
      toast('บันทึกเวลาเปิด-ปิดแล้ว');
      onSaved?.(out?.room);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  // phone: the 7-row table is half a screen, so show the week as one line of text until asked
  if (mobile && !expanded && !dirty) {
    return (
      <div className="space-y-2" aria-label="เวลาเปิด-ปิดแต่ละวัน">
        <p className="text-sm">{summarizeHours(fromRows(rows))}</p>
        <button type="button" onClick={() => setExpanded(true)} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm hover:bg-slate-50">
          {canEdit ? 'แก้ไขเวลาเปิด-ปิด' : 'ดูเวลารายวัน'}
        </button>
      </div>
    );
  }

  return (
    <form noValidate onSubmit={save} className="space-y-3" aria-label="เวลาเปิด-ปิดแต่ละวัน">
      <HoursTable rows={rows} onChange={change} errors={errors} idPrefix={`room-${room.id}-hours`} readOnly={!canEdit} />
      {canEdit && <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className={dirty ? btnPrimary : btnSecondary}>
          บันทึกเวลาเปิด-ปิด
        </button>
        {dirty && <span className="text-xs text-amber-800">มีการแก้ไขที่ยังไม่ได้บันทึก</span>}
      </div>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </form>
  );
}
