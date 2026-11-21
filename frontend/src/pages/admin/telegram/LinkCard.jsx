import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../../../api.js';
import { errorMessage } from '../../../lib/errors.js';
import Notice from '../../../components/Notice.jsx';
import Field, { inputClass } from '../../../components/Field.jsx';
import { btnPrimary, btnSecondary } from '../../../components/buttons.js';
import { toast } from '../../../components/Toast.jsx';

const DEFAULT = '';
const CUSTOM = '__custom__';

// Same rule as the API (notifier/routes.js normalizeLinkBase): http(s)://host[:port] only — no path, query or user.
export function normalizeLinkBase(v) {
  let u;
  try { u = new URL(v); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!u.hostname || u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '') || /[\s<>"']/.test(v)) return null;
  return u.origin;
}
const INVALID = 'ที่อยู่ต้องขึ้นต้นด้วย http:// หรือ https:// และไม่มีส่วนต่อท้าย เช่น http://192.168.137.1:5173';

// The web port this page was opened on: the same port a phone would use to reach the site.
const originFor = (address) => `${window.location.protocol}//${address}${window.location.port ? `:${window.location.port}` : ''}`;

// "ที่อยู่เว็บสำหรับลิงก์ในข้อความ": pick one of this server's own addresses (instead of editing .env) or type one. Used at once.
export default function LinkCard({ info, onInfo }) {
  const [addresses, setAddresses] = useState([]);
  const [choice, setChoice] = useState(null); // DEFAULT | an origin | CUSTOM (null = follow the saved setting)
  const [custom, setCustom] = useState(null); // text typed in the custom field (null = nothing typed yet)
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let live = true;
    // the existing admin endpoint that lists this machine's IPv4 addresses with their interface names
    apiFetch('/api/gateways/install/addresses')
      .then((d) => live && setAddresses(d?.addresses ?? []))
      .catch(() => {})
      .finally(() => live && setLoaded(true));
    return () => { live = false; };
  }, []);

  const options = useMemo(
    () => addresses.map((a) => ({ value: originFor(a.address), label: `${a.interface} — ${originFor(a.address)}${a.virtual ? ' (เครือข่ายเสมือน)' : ''}` })),
    [addresses],
  );
  const saved = info.linkBaseUrl ?? DEFAULT;
  // until the address list has arrived, a saved address is shown as it is (no flash of "กำหนดเอง…")
  const savedIsListed = !loaded || saved === DEFAULT || options.some((o) => o.value === saved);
  const selected = choice ?? (savedIsListed ? saved : CUSTOM);
  const customText = custom ?? (savedIsListed ? '' : saved);
  const wanted = selected === DEFAULT ? DEFAULT : selected === CUSTOM ? customText.trim() : selected;
  const unsaved = wanted !== saved;

  async function save(e) {
    e.preventDefault();
    setError(null);
    let body = DEFAULT;
    if (selected === CUSTOM) {
      body = normalizeLinkBase(customText.trim());
      if (!body) { setError(INVALID); return; }
    } else if (selected !== DEFAULT) body = selected;
    try {
      onInfo(await apiFetch('/api/notifier/settings', { method: 'PUT', body: { linkBaseUrl: body } }));
      setChoice(null);
      setCustom(null);
      toast(body ? 'บันทึกที่อยู่เว็บสำหรับลิงก์แล้ว — ใช้กับข้อความใหม่ทันที' : 'ใช้ที่อยู่เริ่มต้นของโปรแกรมแล้ว');
    } catch (err) {
      setError(err?.status === 400 ? INVALID : errorMessage(err));
    }
  }

  return (
    <section className="bg-white rounded-xl shadow p-4 space-y-3" aria-labelledby="tg-link">
      <div>
        <h2 id="tg-link" className="font-medium">ลิงก์ในข้อความ</h2>
        <p className="text-sm text-slate-600">ข้อความแจ้งเตือนมีลิงก์ “ดูรายละเอียด” เปิดหน้าเหตุการณ์ — ต้องเป็นที่อยู่ที่มือถือของเจ้าหน้าที่เปิดได้</p>
      </div>
      <form noValidate onSubmit={save} className="flex flex-wrap items-start gap-3">
        <Field label="ที่อยู่เว็บสำหรับลิงก์ในข้อความ" className="w-full sm:w-[36rem]" error={selected === CUSTOM ? null : error}>
          <select
            value={selected}
            onChange={(e) => { setChoice(e.target.value); setError(null); }}
            className={inputClass}
          >
            <option value={DEFAULT}>{`ค่าเริ่มต้นของโปรแกรม (${info.publicBaseUrl})`}</option>
            {!loaded && saved !== DEFAULT && <option value={saved}>{saved}</option>}
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            <option value={CUSTOM}>กำหนดเอง…</option>
          </select>
        </Field>
        {selected === CUSTOM && (
          <Field label="ที่อยู่ที่กำหนดเอง" className="w-full sm:w-80" error={error} hint={error ? undefined : 'ตัวอย่าง http://192.168.137.1:5173'}>
            <input value={customText} onChange={(e) => { setCustom(e.target.value); setError(null); }} placeholder="http://192.168.137.1:5173" className={inputClass} />
          </Field>
        )}
        <div className="flex flex-wrap gap-2 sm:pt-6">
          <button type="submit" className={unsaved ? btnPrimary : btnSecondary}>บันทึก</button>
        </div>
      </form>
      <p className="text-sm">
        {'ลิงก์ที่ใช้อยู่ตอนนี้: '}
        <code className="rounded bg-slate-100 px-1" data-testid="base-url">{info.effectiveBaseUrl}</code>
        {info.linkBaseUrl ? '' : ' (ค่าเริ่มต้น)'}
      </p>
      {/* the yellow warning stays only while the link would really point at this machine itself */}
      {info.baseUrlIsLocal && (
        <Notice tone="warning">
          <p className="font-medium" data-testid="local-link-warning">ลิงก์ในข้อความ Telegram จะเปิดจากมือถือไม่ได้ เพราะยังชี้ไปที่เครื่อง server เอง (localhost)</p>
          <p className="text-xs" data-testid="local-link-fix">วิธีแก้: เลือกที่อยู่ของเครื่อง server ที่มือถือเข้าถึงได้จากรายการด้านบน (เช่น Mobile Hotspot หรือ Wi-Fi) แล้วกดบันทึก</p>
        </Notice>
      )}
    </section>
  );
}
