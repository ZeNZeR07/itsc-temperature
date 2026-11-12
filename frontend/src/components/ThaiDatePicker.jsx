import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  THAI_MONTHS, THAI_WEEKDAYS_SHORT, addDaysYmd, daysInMonth, formatThaiDate, monthGrid, parseYmd, toBuddhistYear,
  toGregorianYear, todayYmd, toYmd,
} from '../lib/thaiDate.js';
import { btnSecondary } from './buttons.js';
import { inputClass } from './Field.jsx';

// The one date field for the whole app (replaces <input type="date">, which shows the browser's mm/dd/yyyy).
// value / onChange use 'YYYY-MM-DD' (Gregorian, Asia/Bangkok day); the screen shows "9 พ.ย. 2569" and a calendar
// with Thai month names and the Buddhist year. Put it inside <Field> so the label, hint and error are wired up.
const selectClass = 'rounded-md border border-slate-300 bg-white px-1.5 py-1 text-sm';
const navBtn = 'rounded-md border border-slate-300 bg-white px-2 py-1 text-sm hover:bg-slate-50';

function CalendarIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-slate-500" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="3" y="4.5" width="14" height="12.5" rx="2" />
      <path d="M3 8.5h14M7 2.5v3M13 2.5v3" strokeLinecap="round" />
    </svg>
  );
}

export default function ThaiDatePicker({ value, onChange, clearable = false, className = '', ...rest }) {
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(value || todayYmd());
  const [alignRight, setAlignRight] = useState(false);
  const wrapRef = useRef(null);
  const triggerRef = useRef(null);
  const popRef = useRef(null);
  const pendingFocus = useRef(false);

  const cur = parseYmd(cursor) ?? parseYmd(todayYmd());
  const selected = parseYmd(value) ? value : '';
  const today = todayYmd();

  const openIt = () => {
    setCursor(parseYmd(value) ? value : todayYmd());
    pendingFocus.current = true;
    setOpen(true);
  };
  const close = (refocus) => {
    setOpen(false);
    setAlignRight(false);
    if (refocus) triggerRef.current?.focus();
  };
  const pick = (ymd) => {
    onChange(ymd);
    close(true);
  };

  // outside click closes
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) close(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // keep the popup inside the screen: flip to the right edge when it would overflow (phones)
  useLayoutEffect(() => {
    if (!open || !popRef.current) return;
    const r = popRef.current.getBoundingClientRect();
    if (r.right > window.innerWidth - 8) setAlignRight(true);
  }, [open]);

  // move focus to the day the cursor is on (on open and after arrow keys)
  useEffect(() => {
    if (!open || !pendingFocus.current) return;
    pendingFocus.current = false;
    popRef.current?.querySelector(`[data-ymd="${cursor}"]`)?.focus();
  }, [open, cursor]);

  const moveTo = (y, m, d) => {
    const day = Math.min(d, daysInMonth(y, m));
    setCursor(toYmd(y, m, day));
  };
  const shiftMonth = (delta) => {
    const idx = cur.y * 12 + (cur.m - 1) + delta;
    moveTo(Math.floor(idx / 12), (idx % 12) + 1, cur.d);
  };

  const onGridKey = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    pendingFocus.current = true;
    setCursor(addDaysYmd(cursor, step));
  };
  const onKeyDown = (e) => {
    if (e.key === 'Escape' && open) {
      e.stopPropagation();
      close(true);
    }
  };

  const years = useMemo(() => {
    const ty = parseYmd(today).y;
    const set = new Set([cur.y]);
    for (let y = ty - 8; y <= ty + 2; y += 1) set.add(y);
    return [...set].sort((a, b) => a - b);
  }, [cur.y, today]);
  const weeks = monthGrid(cur.y, cur.m);

  return (
    <div ref={wrapRef} className={`relative ${className}`} onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        {...rest}
        data-value={selected}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? close(false) : openIt())}
        className={`${inputClass} flex min-w-[10.5rem] items-center justify-between gap-2 bg-white text-left`}
      >
        <span className={selected ? '' : 'text-slate-400'}>{selected ? formatThaiDate(selected) : 'เลือกวันที่'}</span>
        <CalendarIcon />
      </button>
      {open && (
        <div
          ref={popRef}
          role="dialog"
          aria-label="เลือกวันที่"
          className={`absolute z-30 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-slate-200 bg-white p-3 shadow-lg ${alignRight ? 'right-0' : 'left-0'}`}
        >
          <div className="flex items-center gap-1.5">
            <button type="button" aria-label="เดือนก่อนหน้า" className={navBtn} onClick={() => shiftMonth(-1)}>‹</button>
            <select
              aria-label="เดือน"
              value={String(cur.m)}
              onChange={(e) => moveTo(cur.y, Number(e.target.value), cur.d)}
              className={`${selectClass} min-w-0 flex-1`}
            >
              {THAI_MONTHS.map((name, i) => (
                <option key={name} value={String(i + 1)}>{name}</option>
              ))}
            </select>
            <select
              aria-label="ปี พ.ศ."
              value={String(toBuddhistYear(cur.y))}
              onChange={(e) => moveTo(toGregorianYear(Number(e.target.value)), cur.m, cur.d)}
              className={selectClass}
            >
              {years.map((y) => (
                <option key={y} value={String(toBuddhistYear(y))}>{toBuddhistYear(y)}</option>
              ))}
            </select>
            <button type="button" aria-label="เดือนถัดไป" className={navBtn} onClick={() => shiftMonth(1)}>›</button>
          </div>
          <table className="mt-2 w-full table-fixed border-separate border-spacing-0.5 text-center text-sm" onKeyDown={onGridKey}>
            <thead>
              <tr>
                {THAI_WEEKDAYS_SHORT.map((w) => (
                  <th key={w} scope="col" className="py-1 text-xs font-medium text-slate-500">{w}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weeks.map((week) => (
                <tr key={week.find(Boolean)}>
                  {week.map((d, i) => {
                    if (!d) return <td key={`e${i}`} />;
                    const ymd = toYmd(cur.y, cur.m, d);
                    const isSel = ymd === selected;
                    return (
                      <td key={d}>
                        <button
                          type="button"
                          data-ymd={ymd}
                          tabIndex={ymd === cursor ? 0 : -1}
                          aria-pressed={isSel}
                          aria-label={`${d} ${THAI_MONTHS[cur.m - 1]} ${toBuddhistYear(cur.y)}`}
                          onClick={() => pick(ymd)}
                          className={`h-8 w-full rounded-md ${isSel ? 'bg-sky-600 font-medium text-white' : ymd === today ? 'border border-sky-400 text-sky-700 hover:bg-sky-50' : 'hover:bg-slate-100'}`}
                        >
                          {d}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2 flex items-center justify-between gap-2">
            <button type="button" className={`${btnSecondary} !px-2 !py-1 text-sm`} onClick={() => pick(todayYmd())}>วันนี้</button>
            {clearable && (
              <button type="button" className={`${btnSecondary} !px-2 !py-1 text-sm`} onClick={() => pick('')}>ล้าง</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
