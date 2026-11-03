import { useEffect } from 'react';

export const LEAVE_CONFIRM = 'มีการแก้ไขผังที่ยังไม่บันทึก ถ้าออกตอนนี้การแก้ไขจะหายไป ต้องการออกโดยไม่บันทึกหรือไม่?';

/**
 * While `dirty`: the browser asks before reload/close (beforeunload), and clicks on in-app links (react-router
 * <Link>/<NavLink> render <a href>) ask for confirmation first. The listener runs in the capture phase on the
 * document, before React's own handler, so a cancelled click never reaches the router.
 */
export function useUnsavedGuard(dirty, confirm = (m) => window.confirm(m)) {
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
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty, confirm]);
}
