import { Link } from 'react-router-dom';

const TONE = {
  danger: 'border-l-4 border-red-500 bg-red-50',
  ok: 'border-l-4 border-green-500',
  neutral: '',
};

// tone highlights a KPI that needs attention; `to` makes the whole card a link.
export default function KpiCard({ label, value, hint, tone = 'neutral', to }) {
  const body = (
    <>
      <p className="text-sm text-slate-500">{label}</p>
      <p className={`text-xl font-semibold ${tone === 'danger' ? 'text-red-700' : 'text-slate-800'}`}>{value}</p>
      {hint && <p className="text-xs text-slate-500 mt-0.5">{hint}</p>}
    </>
  );
  return (
    <div data-testid="kpi" data-tone={tone} className={`bg-white rounded-xl shadow ${TONE[tone] ?? ''}`}>
      {to ? (
        <Link to={to} className="block p-4 rounded-xl hover:bg-slate-50/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500">
          {body}
        </Link>
      ) : (
        <div className="p-4">{body}</div>
      )}
    </div>
  );
}
