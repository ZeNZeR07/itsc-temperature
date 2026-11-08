import { cloneElement, useId } from 'react';

export const inputClass = 'block w-full rounded-md border border-slate-300 px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-sky-500 aria-[invalid=true]:border-red-500';

// Label + control + hint + Thai error right under the field.
// srHint: longer explanation for screen readers / the page's help block; not shown under every field.
// The child control gets id / aria-invalid / aria-describedby wired up.
export default function Field({ label, hint, srHint, error, className = '', children }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : null;
  const errId = error ? `${id}-err` : null;
  const srId = srHint ? `${id}-sr` : null;
  const describedBy = [hintId, srId, errId].filter(Boolean).join(' ') || undefined;
  const control = cloneElement(children, {
    id: children.props.id ?? id,
    'aria-invalid': error ? 'true' : undefined,
    'aria-describedby': describedBy,
  });
  return (
    <div className={`text-sm ${className}`}>
      <label htmlFor={children.props.id ?? id} className="block font-medium text-slate-700 mb-1">
        {label}
      </label>
      {control}
      {srHint && <p id={srId} className="sr-only">{srHint}</p>}
      {hint && (
        <p id={hintId} className="mt-1 text-xs text-slate-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} className="mt-1 text-xs font-medium text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
