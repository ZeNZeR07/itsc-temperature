import { useSyncExternalStore } from 'react';

// App-wide toast store, so any page can call toast('บันทึกแล้ว') without a provider.
// <Toaster /> is rendered once in AppLayout.
const DURATION_MS = 4000;
let items = [];
let nextId = 1;
const listeners = new Set();
const timers = new Map();

function emit() {
  listeners.forEach((l) => l());
}

export function dismissToast(id) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  items = items.filter((t) => t.id !== id);
  emit();
}

export function toast(message, tone = 'success') {
  const id = nextId++;
  items = [...items.slice(-3), { id, message, tone }];
  timers.set(id, setTimeout(() => dismissToast(id), tone === 'error' ? DURATION_MS * 2 : DURATION_MS));
  emit();
  return id;
}

export function clearToasts() {
  timers.forEach((t) => clearTimeout(t));
  timers.clear();
  items = [];
  emit();
}

function subscribe(l) {
  listeners.add(l);
  return () => listeners.delete(l);
}

const TONE = {
  success: 'border-green-600 bg-green-50 text-green-900',
  error: 'border-red-600 bg-red-50 text-red-900',
  info: 'border-sky-600 bg-sky-50 text-sky-900',
};

export function Toaster() {
  const list = useSyncExternalStore(subscribe, () => items);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 p-4 sm:items-end">
      {list.map((t) => (
        <div
          key={t.id}
          role="status"
          className={`pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-lg border-l-4 px-4 py-3 text-sm shadow-lg ${TONE[t.tone] ?? TONE.info}`}
        >
          <span className="flex-1">{t.message}</span>
          <button type="button" aria-label="ปิดข้อความ" onClick={() => dismissToast(t.id)} className="text-lg leading-none opacity-60 hover:opacity-100">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
