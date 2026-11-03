import { useEffect, useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';

export default function TelegramPage() {
  const [info, setInfo] = useState(null);
  const [chatId, setChatId] = useState('');
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);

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
    try {
      const d = await apiFetch('/api/notifier/settings', { method: 'PUT', body: { chatId: chatId.trim() } });
      setInfo(d);
      setMsg('บันทึกแล้ว');
    } catch (err) {
      setError(err?.status === 400 ? 'Chat ID ไม่ถูกต้อง (ตัวเลข หรือ @ชื่อช่อง)' : errorMessage(err));
    }
  }

  async function sendTest() {
    setError(null);
    setMsg(null);
    try {
      const r = await apiFetch('/api/notifier/test', { method: 'POST' });
      if (r.ok) setMsg('ส่งข้อความทดสอบสำเร็จ');
      else setError(`ส่งไม่สำเร็จ: ${r.error ?? 'unknown'}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">ตั้งค่า Telegram</h1>
      <section className="bg-white rounded-xl shadow p-4 space-y-3">
        {info && (
          <ul className="text-sm space-y-1">
            <li className={info.tokenConfigured ? 'text-green-700' : 'text-red-700'}>
              {info.tokenConfigured ? 'ตั้งค่า token แล้ว' : 'ยังไม่ได้ตั้งค่า token (TELEGRAM_BOT_TOKEN ใน .env)'}
            </li>
            <li>ข้อความค้างในคิว: {info.pending}</li>
          </ul>
        )}
        <form onSubmit={save} className="flex items-end gap-2">
          <label className="text-sm">Chat ID
            <input value={chatId} onChange={(e) => setChatId(e.target.value)} className="block rounded border px-2 py-1" />
          </label>
          <button type="submit" className="rounded bg-sky-600 text-white px-3 py-1">บันทึก</button>
          <button type="button" onClick={sendTest} className="rounded border px-3 py-1">ส่งข้อความทดสอบ</button>
        </form>
        {msg && <p role="status" className="text-green-700">{msg}</p>}
        {error && <p role="alert" className="text-red-600">{error}</p>}
      </section>
    </div>
  );
}
