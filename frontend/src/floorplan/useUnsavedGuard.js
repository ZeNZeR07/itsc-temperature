import { useEffect } from 'react';

export const LEAVE_CONFIRM = 'มีการแก้ไขผังที่ยังไม่บันทึก ถ้าออกตอนนี้การแก้ไขจะหายไป ต้องการออกโดยไม่บันทึกหรือไม่?';

const browserConfirm = (m) => window.confirm(m);

// ---- browser Back/Forward ----------------------------------------------------------------------------
// The router reacts to popstate by rendering the other page, which unmounts the plan (and any listener it
// added) before a later listener could ask. Browsers call the listeners of an event fired at window in the
// order they were added, so this one is added when the module loads, before <BrowserRouter> subscribes.
// When the user says no, the event is stopped so the router never sees it, and the history step is undone
// with history.go(); the popstate caused by that step is swallowed too.
let guard = null; // { confirm, here } while a page has unsaved changes
let undoing = false;

function onPopState(e) {
  if (undoing) {
    undoing = false;
    e.stopImmediatePropagation();
    return;
  }
  if (!guard || guard.confirm(LEAVE_CONFIRM)) return;
  e.stopImmediatePropagation();
  // react-router keeps the position in the history stack as history.state.idx; use it to undo the exact step
  const to = e.state?.idx;
  const delta = typeof guard.here === 'number' && typeof to === 'number' ? to - guard.here : -1;
  if (delta === 0) return;
  undoing = true;
  window.history.go(-delta);
}
if (typeof window !== 'undefined') window.addEventListener('popstate', onPopState, true);

/**
 * While `dirty`, leaving the page asks first:
 * - reload/close: beforeunload;
 * - clicks on in-app links (react-router <Link>/<NavLink> render <a href>): a capture-phase click listener on the
 *   document runs before React's own handler, so a cancelled click never reaches the router;
 * - the browser Back/Forward buttons: see onPopState above.
 */
export function useUnsavedGuard(dirty, confirm = browserConfirm) {
  useEffect(() => {
    if (!dirty) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = LEAVE_CONFIRM;
      return LEAVE_CONFIRM;
    };
    const onClick = (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest?.('a[href]');
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      if (!confirm(LEAVE_CONFIRM)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const mine = { confirm, here: window.history.state?.idx };
    guard = mine;
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      if (guard === mine) guard = null;
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty, confirm]);
}
