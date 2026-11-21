import SimBadge from '../components/SimBadge.jsx';

const TONE = {
  ok: 'border-green-300 bg-green-50 text-green-900',
  bad: 'border-red-300 bg-red-50 text-red-900',
  off: 'border-slate-300 bg-slate-50 text-slate-800',
};
const KIND = { ac: 'แอร์', sensor: 'เซนเซอร์' };

/**
 * Phone layout: sensors and ACs as cards under the plan (already sorted left → right by buildPinCards).
 * A card whose kind is in `selectableKinds` is a button that calls onSelect({kind, id}); `selected` highlights one.
 */
export default function PinCardList({ cards, selectableKinds = [], onSelect, selected = null }) {
  if (cards.length === 0) return <p className="text-sm text-slate-500">ยังไม่มีเซนเซอร์หรือแอร์บนผัง</p>;
  // the same reason on several cards (e.g. "ไม่มีเซนเซอร์ใกล้เคียงที่ออนไลน์" on every AC) is written ONCE above the list
  const reasons = cards.filter((c) => c.reason).map((c) => c.reason);
  const shared = reasons.length >= 2 && new Set(reasons).size === 1 ? reasons[0] : null;
  return (
    <div className="space-y-2">
      {shared && <p data-testid="pin-cards-reason" role="note" className="rounded bg-slate-50 px-3 py-2 text-sm text-slate-700">{shared}</p>}
    <ul aria-label="รายการเซนเซอร์และแอร์" className="grid grid-cols-1 gap-2">
      {cards.map((c) => {
        // one full-width row: name | value (status under the value); a long reason gets its own line below, so it
        // can never squeeze the name into a column of one word per line
        const body = (
          <>
            <span className="flex w-full items-center gap-3">
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-slate-600">
                  {KIND[c.kind]}
                  {c.draft ? ' · ยังไม่บันทึก' : ''}
                </span>
                <span className="block break-words text-base font-semibold">
                  {c.title}
                  {c.simulated && <SimBadge sensor={{ simulated: true }} className="ml-2 align-middle" />}
                  {c.subtitle && <span className="ml-1 text-sm font-normal text-slate-600">{c.subtitle}</span>}
                </span>
                {c.kindText && <span data-testid="pin-card-kind" className="block text-sm text-slate-600">{c.kindText}</span>}
              </span>
              <span className="shrink-0 text-right">
                <span data-testid="pin-card-value" className="block whitespace-nowrap text-lg font-semibold tabular-nums">{c.value}</span>
                {c.status && <span className="block text-sm">{c.status}</span>}
              </span>
            </span>
            {c.reason && !shared && <span data-testid="pin-card-reason" className="mt-1 block w-full text-sm text-slate-700">{c.reason}</span>}
          </>
        );
        const cls = `flex w-full flex-col rounded-lg border px-3 py-2 text-left ${TONE[c.tone]} ${
          selected?.kind === c.kind && selected.id === c.id ? 'ring-2 ring-sky-600' : ''
        } ${c.draft ? 'border-dashed' : ''}`;
        return (
          <li key={c.key} data-testid="pin-card" data-kind={c.kind}>
            {selectableKinds.includes(c.kind) ? (
              <button
                type="button"
                className={`${cls} min-h-12`}
                aria-pressed={selected?.kind === c.kind && selected.id === c.id}
                onClick={() => onSelect?.({ kind: c.kind, id: c.id })}
              >
                {body}
              </button>
            ) : (
              <div className={cls}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
    </div>
  );
}
