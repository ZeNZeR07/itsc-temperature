import { useState } from 'react';
import { apiFetch } from '../../../api.js';
import { errorMessage } from '../../../lib/errors.js';
import Notice from '../../../components/Notice.jsx';
import Field, { inputClass } from '../../../components/Field.jsx';
import { btnPrimary, btnSecondary } from '../../../components/buttons.js';
import { toast } from '../../../components/Toast.jsx';
import { TimeSelect } from '../centre/HoursEditor.jsx';
import { sendErrorText } from './sendError.js';

const TO_OPTIONS = [['main', 'กลุ่มหลัก (เจ้าหน้าที่)'], ['admin', 'กลุ่มผู้ดูแลระบบ'], ['both', 'ทั้งสองกลุ่ม']];

// Daily summary: one message a day (default OFF). The server sends it at the chosen time (Asia/Bangkok) and never twice for the same day.
export default function SummaryCard({ info, onInfo }) {
  const s = info.summary;
  const [enabled, setEnabled] = useState(s.enabled);
  const [time, setTime] = useState(s.time);
  const [to, setTo] = useState(s.to);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const unsaved = enabled !== s.enabled || time !== s.time || to !== s.to;
  // an admin-routed summary with no admin group goes to the main group (like every other message)
  const noAdminGroup = !info.adminChatId && (to === 'admin' || to === 'both');

  async function save(e) {
    e.preventDefault();
    setResult(null);
    try {
      onInfo(await apiFetch('/api/notifier/settings', { method: 'PUT', body: { summaryEnabled: enabled, summaryTime: time, summaryTo: to } }));
      toast(enabled ? `บันทึกแล้ว — ส่งสรุปประจำวันเวลา ${time} น.` : 'บันทึกแล้ว — ปิดการส่งสรุปประจำวัน');
    } catch (err) {
      setResult({ tone: 'error', text: errorMessage(err) });
    }
  }

  async function sendNow() {
    setResult(null);
    setBusy(true);
    try {
      const r = await apiFetch('/api/notifier/summary-test', { method: 'POST' });
      setResult(r.ok ? { tone: 'success', text: 'ส่งสรุปของวันนี้แล้ว (ทดสอบ)', extra: 'ตรวจดูข้อความในกลุ่ม Telegram' } : { tone: 'error', text: `ส่งไม่สำเร็จ: ${sendErrorText(r.error)}` });
    } catch (err) {
      setResult({ tone: 'error', text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="bg-white rounded-xl shadow p-4 space-y-3" aria-labelledby="tg-summary">
      <div>
        <h2 id="tg-summary" className="font-medium">สรุปประจำวัน</h2>
        <p className="text-sm text-slate-600">
          ข้อความเดียวต่อวัน: เหตุการณ์ของวัน นาทีที่อุณหภูมิอยู่นอกเกณฑ์ของแต่ละเซนเซอร์ gateway ขาดการเชื่อมต่อ เซนเซอร์ที่ไม่ส่งข้อมูล แบตเตอรี่ต่ำ และความครบถ้วนของข้อมูล
        </p>
      </div>
      <form noValidate onSubmit={save} className="space-y-3">
        <label className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-medium ${enabled ? 'bg-green-100 text-green-800' : 'bg-slate-100 text-slate-600'}`}>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4" />
          ส่งสรุปประจำวัน
        </label>
        <div className="flex flex-wrap items-start gap-3">
          <Field label="เวลาที่ส่ง" className="w-32" hint="เวลาประเทศไทย">
            <TimeSelect value={time} step={5} onChange={(e) => setTime(e.target.value)} className={inputClass} />
          </Field>
          <Field label="ส่งไปที่" className="w-full sm:w-64">
            <select value={to} onChange={(e) => setTo(e.target.value)} className={inputClass}>
              {TO_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          <div className="flex flex-wrap gap-2 sm:pt-6">
            <button type="submit" className={unsaved ? btnPrimary : btnSecondary}>บันทึก</button>
            <button type="button" onClick={sendNow} disabled={busy || !info.tokenConfigured || unsaved} className={btnSecondary}>
              ส่งสรุปของวันนี้ตอนนี้ (ทดสอบ)
            </button>
          </div>
        </div>
        {noAdminGroup && <p className="text-xs text-amber-700">ยังไม่ได้ตั้งกลุ่มผู้ดูแลระบบ — สรุปจะส่งไปที่กลุ่มหลักแทน</p>}
        <p className="text-xs text-slate-500">
          ส่งวันละครั้งตามเวลาที่ตั้ง ถ้าเครื่อง server ปิดอยู่ตอนนั้นจะไม่ส่งย้อนหลังในวันถัดไป · ควรตั้งหลังเวลาปิดศูนย์เพื่อให้สรุปครบทั้งวัน
          {s.lastDay ? ` · ส่งล่าสุดของวันที่ ${s.lastDay}` : ''}
        </p>
      </form>
      {unsaved && <p className="text-sm text-amber-700">ยังไม่ได้บันทึก — ปุ่มทดสอบจะใช้ค่าที่บันทึกไว้ล่าสุด</p>}
      {result && (
        <Notice tone={result.tone}>
          <span role="status">{result.text}</span>
          {result.extra && <span className="block text-xs">{result.extra}</span>}
        </Notice>
      )}
    </section>
  );
}
