export default function LoadingState({ label = 'กำลังโหลด...', className = '' }) {
  return (
    <p aria-busy="true" aria-live="polite" className={`flex items-center gap-2 text-slate-500 ${className}`}>
      <span aria-hidden="true" className="inline-block h-4 w-4 rounded-full border-2 border-slate-300 border-t-sky-600 motion-safe:animate-spin" />
      {label}
    </p>
  );
}
