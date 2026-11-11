import { useCallback, useEffect, useId, useRef, useState } from 'react';

// Modal confirmation in Thai. Escape / ยกเลิก / clicking the backdrop cancel.
export function ConfirmDialog({
  title, message, items, confirmLabel = 'ยืนยัน', cancelLabel = 'ยกเลิก', tone = 'danger', busy = false, autoFocusConfirm = true,
  onConfirm, onCancel, children,
}) {
  const titleId = useId();
  const confirmRef = useRef(null);
  useEffect(() => {
    if (autoFocusConfirm) confirmRef.current?.focus();
    const onKey = (e) => e.key === 'Escape' && onCancel();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onCancel]);
  const btn = tone === 'danger' ? 'bg-red-600 hover:bg-red-700' : 'bg-sky-600 hover:bg-sky-700';
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl space-y-3">
        <h2 id={titleId} className="text-lg font-semibold text-slate-900">{title}</h2>
        {message && <p className="text-sm text-slate-600">{message}</p>}
        {items?.length > 0 && (
          <ul className="max-h-48 list-disc space-y-0.5 overflow-y-auto rounded bg-slate-50 py-2 pl-7 pr-3 text-sm text-slate-800">
            {items.map((t, i) => <li key={i}>{t}</li>)}
          </ul>
        )}
        {children}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onCancel} className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50">
            {cancelLabel}
          </button>
          <button ref={confirmRef} type="button" disabled={busy} onClick={onConfirm} className={`rounded-md px-3 py-1.5 font-medium text-white disabled:opacity-50 ${btn}`}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// const [confirm, dialog] = useConfirm();  ...  if (await confirm({ title, message, confirmLabel })) doIt();
export function useConfirm() {
  const [req, setReq] = useState(null);
  const resolveRef = useRef(null);
  const confirm = useCallback(
    (opts) =>
      new Promise((resolve) => {
        resolveRef.current = resolve;
        setReq(opts);
      }),
    [],
  );
  const close = useCallback((result) => {
    resolveRef.current?.(result);
    resolveRef.current = null;
    setReq(null);
  }, []);
  const onCancel = useCallback(() => close(false), [close]);
  const dialog = req ? (
    <ConfirmDialog
      title={req.title}
      message={req.message}
      confirmLabel={req.confirmLabel}
      cancelLabel={req.cancelLabel}
      tone={req.tone}
      items={req.items}
      onConfirm={() => close(true)}
      onCancel={onCancel}
    />
  ) : null;
  return [confirm, dialog];
}
