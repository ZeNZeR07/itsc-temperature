const TONE = {
  error: 'bg-red-50 text-red-800 border-red-200',
  warning: 'bg-amber-50 text-amber-900 border-amber-200',
  success: 'bg-green-50 text-green-800 border-green-200',
  info: 'bg-sky-50 text-sky-900 border-sky-200',
};

// Inline banner. Errors are announced (role="alert") and can offer a retry.
export default function Notice({ tone = 'info', onRetry, className = '', children }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : undefined}
      className={`flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm ${TONE[tone] ?? TONE.info} ${className}`}
    >
      <div className="flex-1 min-w-0">{children}</div>
      {onRetry && (
        <button type="button" onClick={onRetry} className="rounded border border-current px-2 py-0.5 text-xs font-medium hover:bg-white/60">
          ลองใหม่
        </button>
      )}
    </div>
  );
}
