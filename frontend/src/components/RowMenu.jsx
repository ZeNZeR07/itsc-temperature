import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

const item = 'block w-full px-3 py-1.5 text-left text-sm hover:bg-slate-50 whitespace-nowrap disabled:opacity-50';

// "⋯" button with a small popup of secondary row actions.
// items: { label, to } (link) or { label, onClick, danger?, disabled? } (button). Falsy entries are skipped.
// Closes on Escape, on an outside click and after an item is chosen.
export default function RowMenu({ label, items }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);
  const shown = items.filter(Boolean);
  return (
    <span ref={ref} className="relative inline-block text-left">
      <button type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm leading-none hover:bg-slate-50">⋯</button>
      {open && (
        <ul role="menu" aria-label={label} className="absolute left-0 sm:left-auto sm:right-0 z-20 mt-1 min-w-[10rem] rounded-md border border-slate-200 bg-white py-1 shadow-lg">
          {shown.map((it) => (
            <li key={it.label} role="none">
              {it.to ? (
                <Link role="menuitem" to={it.to} className={`${item} text-slate-800`} onClick={() => setOpen(false)}>{it.label}</Link>
              ) : (
                <button type="button" role="menuitem" disabled={it.disabled} className={`${item} ${it.danger ? 'text-red-700' : 'text-slate-800'}`}
                  onClick={() => { setOpen(false); it.onClick(); }}>{it.label}</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
