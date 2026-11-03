// "Nothing here yet" with a hint about what to do next.
export default function EmptyState({ title, children, className = '' }) {
  return (
    <div className={`rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center ${className}`}>
      <p className="font-medium text-slate-600">{title}</p>
      {children && <div className="mt-1 text-sm text-slate-500">{children}</div>}
    </div>
  );
}
