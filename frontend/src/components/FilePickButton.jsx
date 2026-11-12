import { useId, useRef, useState } from 'react';
import { btnSecondary } from './buttons.js';

export const NO_FILE_TEXT = 'ยังไม่ได้เลือกไฟล์';

// Our own "เลือกไฟล์…" button + the chosen file name, instead of the browser's English "Choose File / No file chosen".
// The real <input type="file"> stays in the page (visually hidden, aria-label = `label`) and the button opens it.
// onChange gets the input's change event as usual. fileName: pass it to control the shown name (null = none chosen), else it
// shows the last file picked here; emptyText replaces "ยังไม่ได้เลือกไฟล์" (e.g. "มีรูปผังที่บันทึกไว้แล้ว").
export default function FilePickButton({ label, caption, accept, disabled, onChange, fileName, emptyText = NO_FILE_TEXT }) {
  const id = useId();
  const input = useRef(null);
  const [last, setLast] = useState(null);
  const shown = fileName !== undefined ? fileName : last;
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-sm">
      <span id={id} className="mr-1">{caption}</span>
      <input
        ref={input}
        type="file"
        accept={accept}
        disabled={disabled}
        aria-label={label}
        aria-hidden="true"
        tabIndex={-1}
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) setLast(f.name);
          return onChange?.(e);
        }}
      />
      <button type="button" disabled={disabled} aria-describedby={id} onClick={() => input.current?.click()} className={`${btnSecondary} !px-3 !py-1 text-sm`}>
        เลือกไฟล์…
      </button>
      <span className={shown ? 'text-slate-800' : 'text-slate-500'} data-testid="picked-file-name">{shown ?? emptyText}</span>
    </span>
  );
}
