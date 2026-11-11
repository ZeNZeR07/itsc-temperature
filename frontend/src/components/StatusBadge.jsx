export const TONE_CLASS = {
  danger: 'bg-red-100 text-red-800 ring-red-200',
  warning: 'bg-amber-100 text-amber-900 ring-amber-200',
  ok: 'bg-green-100 text-green-800 ring-green-200',
  info: 'bg-sky-100 text-sky-800 ring-sky-200',
  offline: 'bg-slate-500 text-white ring-slate-500',
  neutral: 'bg-slate-100 text-slate-700 ring-slate-200',
  // a sensor that has not sent anything yet (still being installed): lighter than ออฟไลน์, which is a problem
  never: 'bg-white text-slate-600 ring-slate-300',
};

// Small coloured pill for states (incident state, sensor status, account status...).
export default function StatusBadge({ tone = 'neutral', className = '', children, ...rest }) {
  return (
    <span
      data-tone={tone}
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${TONE_CLASS[tone] ?? TONE_CLASS.neutral} ${className}`}
      {...rest}
    >
      {children}
    </span>
  );
}
