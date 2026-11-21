import { useEffect, useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import PageHeader from '../../components/PageHeader.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import Notice from '../../components/Notice.jsx';
import Field, { inputClass } from '../../components/Field.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import { btnPrimary, btnSecondary } from '../../components/buttons.js';

// Same rule as the API (notifier/routes.js): numeric id (groups are negative) or @channelname; empty clears it.
const CHAT_ID_RE = /^(-?\d{1,20}|@[A-Za-z0-9_]{5,64})$/;
const CHAT_ID_INVALID = 'Chat ID ต้องเป็นตัวเลข (กลุ่มมักขึ้นต้นด้วย -100) หรือ @ชื่อช่อง';

const SEND_ERRORS = {
  token_missing: 'ยังไม่ได้ตั้งค่า token ของบอท (TELEGRAM_BOT_TOKEN ใน .env)',
  chat_id_missing: 'ยังไม่ได้ตั้ง Chat ID — กรอกแล้วกดบันทึกก่อน',
  network_error: 'เชื่อมต่อ Telegram ไม่ได้ ตรวจสอบอินเทอร์เน็ตของเซิร์ฟเวอร์',
  notifier_not_running: 'ระบบส่งข้อความยังไม่ทำงาน ลองใหม่อีกครั้งในอีกสักครู่',
};

// Shown while PUBLIC_BASE_URL (the address in every Telegram link) points to the server itself.
const LOCAL_LINK_WARNING = 'ลิงก์ในข้อความ Telegram จะเปิดจากมือถือไม่ได้ เพราะยังชี้ไปที่เครื่อง server เอง (localhost)';
// The page cannot open docs/run-guide.md for the user: say the steps in one line and where the file is on the server.
const LOCAL_LINK_FIX = 'วิธีแก้: บนเครื่อง server เปิดไฟล์ .env (ในโฟลเดอร์โปรแกรม) แก้บรรทัด PUBLIC_BASE_URL เป็นที่อยู่ที่มือถือเข้าถึงได้ เช่น http://<IP ของเครื่อง server>:5173 แล้วรีสตาร์ทโปรแกรม (รายละเอียด: คู่มือ docs/run-guide.md หัวข้อ 8 บนเครื่อง server)';

function sendErrorText(code) {
  if (!code) return 'ไม่ทราบสาเหตุ';
  if (SEND_ERRORS[code]) return SEND_ERRORS[code];
  if (/chat not found/i.test(code)) return `ไม่พบกลุ่มนี้ ตรวจสอบ Chat ID และเพิ่มบอทเข้ากลุ่มก่อน (${code})`;
  if (/bot was kicked|not a member|forbidden/i.test(code)) return `บอทไม่ได้อยู่ในกลุ่มหรือถูกนำออก (${code})`;
  return code;
}

export default function TelegramPage() {
  const [info, setInfo] = useState(null);
  const [chatId, setChatId] = useState('');
  const [fieldError, setFieldError] = useState(null);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch('/api/notifier/settings')
      .then((d) => {
        setInfo(d);
        setChatId(d.chatId ?? '');
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);

  async function save(e) {
    e.preventDefault();
    setError(null);
    setMsg(null);
    const v = chatId.trim();
    if (v && !CHAT_ID_RE.test(v)) {
      setFieldError(CHAT_ID_INVALID);
      return;
    }
    setFieldError(null);
    try {
      const d = await apiFetch('/api/notifier/settings', { method: 'PUT', body: { chatId: v } });
      setInfo(d);
      setMsg(v ? 'บันทึกแล้ว' : 'ล้าง Chat ID แล้ว — ระบบจะไม่ส่ง Telegram');
    } catch (err) {
      if (err?.status === 400) setFieldError(CHAT_ID_INVALID);
      else setError(errorMessage(err));
    }
  }

  async function sendTest() {
    setError(null);
    setMsg(null);
    setBusy(true);
    try {
      const r = await apiFetch('/api/notifier/test', { method: 'POST' });
      if (r.ok) setMsg('ส่งข้อความทดสอบสำเร็จ');
      else setError(`ส่งไม่สำเร็จ: ${sendErrorText(r.error)}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const unsaved = info && chatId.trim() !== (info.chatId ?? '');

  return (
    <div className="space-y-4">
      <PageHeader title="Telegram" description="กลุ่ม Telegram ที่จะรับการแจ้งเตือนเหตุการณ์" />
      <section className="bg-white rounded-xl shadow p-4 space-y-4">
        {info === null ? (
          !error && <LoadingState />
        ) : (
          <ul className="text-sm space-y-1">
            <li className="flex items-center gap-2">
              <StatusBadge tone={info.tokenConfigured ? 'ok' : 'danger'}>{info.tokenConfigured ? 'พร้อม' : 'ยังไม่พร้อม'}</StatusBadge>
              <span>{info.tokenConfigured ? 'ตั้งค่า token แล้ว' : 'ยังไม่ได้ตั้งค่า token (TELEGRAM_BOT_TOKEN ใน .env)'}</span>
            </li>
            <li>{`ข้อความค้างในคิว: ${info.pending}`}</li>
            {info.publicBaseUrl && (
              <li>
                {'ที่อยู่เว็บในลิงก์ของข้อความ: '}
                <code className="rounded bg-slate-100 px-1" data-testid="base-url">{info.publicBaseUrl}</code>
              </li>
            )}
          </ul>
        )}
        {info?.baseUrlIsLocal && (
          <Notice tone="warning">
            <p className="font-medium" data-testid="local-link-warning">{LOCAL_LINK_WARNING}</p>
            <p className="text-xs" data-testid="local-link-fix">{LOCAL_LINK_FIX}</p>
          </Notice>
        )}
        <form noValidate onSubmit={save} className="flex flex-wrap items-start gap-3">
          <Field
            label="Chat ID"
            className="w-full sm:w-80"
            error={fieldError}
            hint="เพิ่มบอทเข้ากลุ่มก่อน แล้วหา Chat ID ได้จาก @userinfobot หรือ getUpdates ของบอท (กลุ่มมักขึ้นต้นด้วย -100) เว้นว่างเพื่อปิดการส่ง"
          >
            <input value={chatId} onChange={(e) => setChatId(e.target.value)} placeholder="-1001234567890" className={inputClass} />
          </Field>
          <div className="flex flex-wrap gap-2 sm:pt-6">
            {/* same pattern as the centre / rules / sensor pages: secondary while nothing changed, primary once edited */}
            <button type="submit" className={unsaved ? btnPrimary : btnSecondary}>บันทึก</button>
            <button
              type="button"
              onClick={sendTest}
              disabled={busy || !info?.tokenConfigured}
              title={info?.tokenConfigured ? undefined : 'ต้องตั้ง token ก่อน'}
              className="rounded-md border border-slate-300 px-4 py-1.5 hover:bg-slate-50 disabled:opacity-50"
            >
              ส่งข้อความทดสอบ
            </button>
          </div>
        </form>
        {info && !info.tokenConfigured && <p className="text-sm text-slate-600">ปุ่ม “ส่งข้อความทดสอบ” ใช้ไม่ได้ — ต้องตั้ง token ก่อน</p>}
        {unsaved && <p className="text-sm text-amber-700">Chat ID ยังไม่ได้บันทึก — การส่งทดสอบจะใช้ค่าที่บันทึกไว้ล่าสุด</p>}
        {msg && (
          <Notice tone="success">
            <span role="status">{msg}</span>
            {msg === 'ส่งข้อความทดสอบสำเร็จ' && <span className="block text-xs">ตรวจดูข้อความในกลุ่ม Telegram</span>}
          </Notice>
        )}
        {/* its own yellow box under the green one: inside the green box the warning looked like part of the success message */}
        {msg === 'ส่งข้อความทดสอบสำเร็จ' && info?.baseUrlIsLocal && (
          <Notice tone="warning">
            <span data-testid="test-link-warning">ข้อความทดสอบส่งแล้ว แต่ลิงก์ในข้อความจะเปิดจากมือถือไม่ได้ (ดูคำเตือนสีเหลืองด้านบน)</span>
          </Notice>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </section>
    </div>
  );
}
