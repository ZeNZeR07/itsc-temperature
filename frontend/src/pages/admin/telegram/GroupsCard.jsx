import { useState } from 'react';
import { apiFetch } from '../../../api.js';
import { errorMessage } from '../../../lib/errors.js';
import Notice from '../../../components/Notice.jsx';
import Field, { inputClass } from '../../../components/Field.jsx';
import { btnPrimary, btnSecondary } from '../../../components/buttons.js';
import { toast } from '../../../components/Toast.jsx';
import { CHAT_ID_INVALID, CHAT_ID_RE, sendErrorText } from './sendError.js';

// One Telegram group: its Chat ID (บันทึก) and a test message to THAT group (the admin group never falls back to the main one in a test).
function GroupForm({ target, label, hint, field, info, onInfo, setResult }) {
  const saved = info[field] ?? '';
  const [value, setValue] = useState(saved);
  const [fieldError, setFieldError] = useState(null);
  const [busy, setBusy] = useState(false);
  const unsaved = value.trim() !== saved;

  async function save(e) {
    e.preventDefault();
    setResult(null);
    const v = value.trim();
    if (v && !CHAT_ID_RE.test(v)) { setFieldError(CHAT_ID_INVALID); return; }
    setFieldError(null);
    try {
      onInfo(await apiFetch('/api/notifier/settings', { method: 'PUT', body: { [field]: v } }));
      toast(v ? `บันทึก ${label} แล้ว` : `ล้าง Chat ID ของ${label}แล้ว`);
    } catch (err) {
      if (err?.status === 400) setFieldError(CHAT_ID_INVALID);
      else setResult({ tone: 'error', text: errorMessage(err) });
    }
  }

  async function sendTest() {
    setResult(null);
    setBusy(true);
    try {
      const r = await apiFetch('/api/notifier/test', { method: 'POST', body: { target } });
      if (r.ok) setResult({ tone: 'success', text: `ส่งข้อความทดสอบไปที่${label}สำเร็จ`, link: r.link, extra: 'ตรวจดูข้อความในกลุ่ม Telegram' });
      else setResult({ tone: 'error', text: `ส่งไม่สำเร็จ: ${sendErrorText(r.error)}` });
    } catch (err) {
      setResult({ tone: 'error', text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form noValidate onSubmit={save} data-testid={`group-${target}`} className="flex flex-wrap items-start gap-3">
      <Field label={label} className="w-full sm:w-80" error={fieldError} hint={hint}>
        <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="-1001234567890" className={inputClass} />
      </Field>
      <div className="flex flex-wrap gap-2 sm:pt-6">
        {/* same pattern as the centre / rules / sensor pages: secondary while nothing changed, primary once edited */}
        <button type="submit" aria-label={`บันทึก ${label}`} className={unsaved ? btnPrimary : btnSecondary}>บันทึก</button>
        <button
          type="button"
          onClick={sendTest}
          disabled={busy || !info.tokenConfigured || unsaved}
          title={!info.tokenConfigured ? 'ต้องตั้ง token ก่อน' : unsaved ? 'กดบันทึก Chat ID ก่อน' : undefined}
          aria-label={`ส่งข้อความทดสอบไปที่${label}`}
          className={btnSecondary}
        >
          ส่งข้อความทดสอบ
        </button>
      </div>
    </form>
  );
}

// The two Telegram groups: กลุ่มหลัก (staff) gets the everyday alerts, กลุ่มผู้ดูแลระบบ the technical ones (each rule picks on the rules page).
export default function GroupsCard({ info, onInfo }) {
  const [result, setResult] = useState(null);
  return (
    <section className="bg-white rounded-xl shadow p-4 space-y-4" aria-labelledby="tg-groups">
      <div>
        <h2 id="tg-groups" className="font-medium">กลุ่ม Telegram ที่รับการแจ้งเตือน</h2>
        <p className="text-sm text-slate-600">เลือกว่าเหตุการณ์แต่ละแบบจะส่งไปกลุ่มไหนได้ที่หน้า “กฎการแจ้งเตือน” · เพิ่มบอทเข้ากลุ่มก่อน แล้วหา Chat ID ได้จาก @userinfobot หรือ getUpdates ของบอท</p>
      </div>
      <GroupForm
        target="main" field="chatId" label="กลุ่มหลัก (เจ้าหน้าที่)" info={info} onInfo={onInfo} setResult={setResult}
        hint="อุณหภูมิและแอร์ผิดปกติ ส่งมาที่นี่ · เว้นว่างเพื่อปิดการส่ง"
      />
      <GroupForm
        target="admin" field="adminChatId" label="กลุ่มผู้ดูแลระบบ" info={info} onInfo={onInfo} setResult={setResult}
        hint="gateway / เซนเซอร์ไม่ส่งข้อมูล และแบตเตอรี่ต่ำ ส่งมาที่นี่ · ถ้ายังไม่ตั้ง ข้อความของกลุ่มนี้จะส่งไปที่กลุ่มหลักแทน (ไม่หาย)"
      />
      {!info.tokenConfigured && <p className="text-sm text-slate-600">ปุ่ม “ส่งข้อความทดสอบ” ใช้ไม่ได้ — ต้องตั้ง token ก่อน</p>}
      {result && (
        <Notice tone={result.tone}>
          <span role="status">{result.text}</span>
          {result.extra && <span className="block text-xs">{result.extra}</span>}
          {result.link && <span className="block text-xs" data-testid="test-link">{`ลิงก์ในข้อความ: ${result.link.replace(/\/$/, '')}/incidents/…`}</span>}
        </Notice>
      )}
      {result?.tone === 'success' && info.baseUrlIsLocal && (
        <Notice tone="warning">
          <span data-testid="test-link-warning">ข้อความทดสอบส่งแล้ว แต่ลิงก์ในข้อความจะเปิดจากมือถือไม่ได้ (ดูคำเตือนสีเหลืองด้านล่าง)</span>
        </Notice>
      )}
    </section>
  );
}
