import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';

// One highlight colour, only while hovered or keyboard-focused (focus-visible) — a mouse-opened menu shows no highlighted item.
const item = 'block w-full px-3 py-1.5 text-left text-sm hover:bg-slate-100 focus-visible:bg-slate-100 focus:outline-none whitespace-nowrap disabled:opacity-50';
const GAP = 4; // px between the button and the popup
const MARGIN = 4; // px kept free at the viewport edges

// Pure placement maths (exported for tests): the popup is `position: fixed`, right-aligned with the button (left-aligned when
// there is no room on the left), opens downward and
// flips upward when there is not enough room below; if neither side fits it takes the larger side and scrolls inside itself.
export function placeMenu(btn, size, view) {
  const spaceBelow = view.height - btn.bottom - GAP - MARGIN;
  const spaceAbove = btn.top - GAP - MARGIN;
  const placement = size.height <= spaceBelow || spaceBelow >= spaceAbove ? 'bottom' : 'top';
  const room = placement === 'bottom' ? spaceBelow : spaceAbove;
  const height = Math.min(size.height, Math.max(room, 0));
  const top = placement === 'bottom' ? btn.bottom + GAP : Math.max(MARGIN, btn.top - GAP - height);
  // right edges aligned; a button too close to the left edge (phone card with its buttons at the left) would push the popup
  // off-screen and the clamp would drag it over the row's labels, so there it opens from the button's left edge instead
  const rightAligned = btn.right - size.width;
  const anchorLeft = rightAligned >= MARGIN ? rightAligned : btn.left;
  const left = Math.max(MARGIN, Math.min(anchorLeft, view.width - size.width - MARGIN));
  return { placement, top, left, maxHeight: size.height > room ? Math.max(room, 0) : null };
}

// "⋯" button with a small popup of secondary row actions.
// items: { label, to } (link) or { label, onClick, danger?, disabled? } (button). Falsy entries are skipped.
// The popup is rendered in a portal on document.body (so table wrappers with overflow never clip it or grow a scrollbar).
// Closes on Escape, an outside click, scroll, resize, a route change and after an item is chosen.
export default function RowMenu({ label, items }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ placement: 'bottom', top: 0, left: 0, maxHeight: null });
  const btnRef = useRef(null);
  const menuRef = useRef(null);
  const anchor = useRef(null); // where the button was when the popup was placed
  const byKeyboard = useRef(false); // opened with Enter/Space/arrows → focus the first item; with the mouse → focus the menu itself
  const location = useLocation();

  const close = useCallback((focusButton) => {
    setOpen(false);
    if (focusButton) btnRef.current?.focus({ preventScroll: true });
  }, []);

  // route change closes the popup
  useEffect(() => { setOpen(false); }, [location]);

  const place = useCallback(() => {
    if (!btnRef.current || !menuRef.current) return;
    const b = btnRef.current.getBoundingClientRect();
    const m = menuRef.current.getBoundingClientRect();
    // natural height: when a previous maxHeight clipped it, scrollHeight is the real content height
    const height = Math.max(m.height, menuRef.current.scrollHeight || 0);
    anchor.current = { top: b.top, left: b.left };
    setPos(placeMenu(b, { width: m.width, height }, { width: window.innerWidth, height: window.innerHeight }));
  }, []);
  // measure + place before paint, then focus the first item
  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);
  // the page can shift under an open popup without any scroll (rows reloading, a banner appearing, fonts loading): the popup
  // is `position: fixed`, so follow the button instead of staying where it was first placed
  useEffect(() => {
    if (!open) return undefined;
    let frame = requestAnimationFrame(function follow() {
      const b = btnRef.current?.getBoundingClientRect();
      if (b && anchor.current && (Math.abs(b.top - anchor.current.top) >= 1 || Math.abs(b.left - anchor.current.left) >= 1)) place();
      frame = requestAnimationFrame(follow);
    });
    return () => cancelAnimationFrame(frame);
  }, [open, place]);
  useEffect(() => {
    if (!open || !menuRef.current) return;
    const first = byKeyboard.current && menuRef.current.querySelector('[role="menuitem"]:not(:disabled)');
    (first || menuRef.current).focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(true); } };
    const onDown = (e) => {
      const t = e.target;
      if (menuRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      close(false);
    };
    const onScroll = (e) => {
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) return; // scrolling the popup itself
      // a scroll event that did not move the button (e.g. the late event of the scroll that brought it into view) keeps the popup
      const b = btnRef.current?.getBoundingClientRect();
      if (b && anchor.current && Math.abs(b.top - anchor.current.top) < 1 && Math.abs(b.left - anchor.current.left) < 1) return;
      close(false);
    };
    const onResize = () => close(false);
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true); // capture: catches scrolling of any ancestor, e.g. the table wrapper
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, close]);

  const onMenuKey = (e) => {
    const els = [...menuRef.current.querySelectorAll('[role="menuitem"]:not(:disabled)')];
    if (!els.length) return;
    const i = els.indexOf(document.activeElement);
    const go = (n) => { e.preventDefault(); els[(n + els.length) % els.length].focus({ preventScroll: true }); };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i < 0 ? els.length - 1 : i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(els.length - 1);
    else if (e.key === 'Tab') close(true); // focus returns to the button, then Tab moves on from there
  };
  const onButtonKey = (e) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); byKeyboard.current = true; setOpen(true); }
  };

  const shown = items.filter(Boolean);
  const choose = (fn) => () => { close(true); fn?.(); };
  return (
    <span className="inline-block text-left">
      <button ref={btnRef} type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={(e) => { byKeyboard.current = e.detail === 0; setOpen((o) => !o); }} onKeyDown={onButtonKey}
        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm leading-none hover:bg-slate-50">⋯</button>
      {open && createPortal(
        <ul ref={menuRef} role="menu" tabIndex={-1} aria-label={label} data-placement={pos.placement} onKeyDown={onMenuKey}
          style={{ position: 'fixed', top: pos.top, left: pos.left, maxHeight: pos.maxHeight ?? undefined, overflowY: pos.maxHeight != null ? 'auto' : undefined }}
          className="z-[60] min-w-[10rem] rounded-md border border-slate-200 bg-white py-1 shadow-lg focus:outline-none">
          {shown.map((it) => (
            <li key={it.label} role="none">
              {it.to ? (
                <Link role="menuitem" tabIndex={-1} to={it.to} className={`${item} text-slate-800`} onClick={() => close(false)}>{it.label}</Link>
              ) : (
                <button type="button" role="menuitem" tabIndex={-1} disabled={it.disabled} className={`${item} ${it.danger ? 'text-red-700' : 'text-slate-800'}`}
                  onClick={choose(it.onClick)}>{it.label}</button>
              )}
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </span>
  );
}
