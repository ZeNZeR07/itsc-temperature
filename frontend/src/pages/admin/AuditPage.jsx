import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatDateTime } from '../../lib/format.js';
import { dayEndMs, dayStartMs } from '../../lib/thaiDate.js';
import ThaiDatePicker from '../../components/ThaiDatePicker.jsx';
import { formatMac } from '../../lib/mac.js';
import PageHeader from '../../components/PageHeader.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import Notice from '../../components/Notice.jsx';
import { btnSecondary } from '../../components/buttons.js';
import Field, { inputClass } from '../../components/Field.jsx';

const PAGE = 100;

// Audit action codes written by the backend (grep "action:" / log(req, ...) in backend/src).
const ACTION_LABEL = {
  'auth.login_success': 'เข้าสู่ระบบ',
  'auth.login_failed': 'เข้าสู่ระบบไม่สำเร็จ',
  'cli.create_admin': 'สร้างบัญชี admin (คำสั่งบนเซิร์ฟเวอร์)',
  'users.create': 'เพิ่มผู้ใช้',
  'users.update': 'แก้ไขผู้ใช้',
  'devices.sensor.create': 'เพิ่มเซนเซอร์',
  'devices.sensor.update': 'แก้ไขเซนเซอร์ (รวมปิดใช้ชั่วคราว/เปิดใช้)',
  'devices.sensor.delete': 'ลบเซนเซอร์',
  'devices.sensor.restore': 'เพิ่มเซนเซอร์เดิมกลับเข้ามา (กู้คืน)',
  'devices.sensor.wipe_history': 'ล้างประวัติเดิมของเซนเซอร์ (ตอนเพิ่มเข้าระบบ)',
  'devices.sensor.rediscover': 'gateway ได้ยินเซนเซอร์ที่เคยลบ — กลับไปเป็นเซนเซอร์ที่พบใหม่',
  'devices.gateway.create': 'เพิ่ม gateway',
  'devices.gateway.mqtt_password': 'สร้างรหัสผ่าน MQTT ของ gateway',
  'devices.gateway.rename': 'ตั้งชื่อ gateway',
  'devices.gateway.delete': 'ลบ gateway',
  'devices.gateway.remote.tele_period': 'ตั้งรอบส่งค่าของ gateway (ระยะไกล)',
  'devices.gateway.remote.restart': 'สั่ง gateway รีสตาร์ท (ระยะไกล)',
  'devices.gateway.remote.upgrade': 'สั่งอัปเดตเฟิร์มแวร์ gateway (ระยะไกล)',
  'devices.gateway.remote.wifi': 'เปลี่ยน Wi-Fi ของ gateway (ระยะไกล)',
  'devices.gateway.remote.mqtt_password': 'เปลี่ยนรหัสผ่าน MQTT ของ gateway (ระยะไกล)',
  'devices.gateway.remote.mqtt_password_applied': 'gateway ต่อกลับด้วยรหัส MQTT ใหม่แล้ว — ระบบเปลี่ยนรหัสบน broker',
  'devices.gateway.remote.mqtt_password_cancel': 'ยกเลิกการเปลี่ยนรหัสผ่าน MQTT ของ gateway',
  'settings.gateway_install': 'จำชื่อ Wi-Fi/ที่อยู่ MQTT สำหรับติดตั้ง gateway',
  'devices.gateway.retire': 'ลบ gateway (รายการเก่า)', // older entries (before “ลบ gateway” replaced “เลิกใช้”)
  'devices.gateway.restore': 'นำ gateway กลับมาใช้ (เดิม)',
  'devices.gateway.revive': 'gateway ส่งข้อมูลอีก — กลับมาใช้อัตโนมัติ (เดิม)',
  'system.backup': 'สั่ง Backup ตอนนี้',
  'system.backup_failed': 'สั่ง Backup ตอนนี้ — ไม่สำเร็จ',
  'devices.room.create': 'เพิ่มศูนย์',
  'devices.room.update': 'แก้ไขข้อมูลศูนย์',
  'devices.room.hours': 'แก้ไขเวลาเปิด-ปิดศูนย์',
  'devices.room.archive': 'ลบศูนย์',
  'devices.room.restore': 'กู้คืนศูนย์',
  'devices.ac.create': 'เพิ่มแอร์',
  'devices.ac.update': 'แก้ไขแอร์',
  'devices.ac.delete': 'ปิดใช้แอร์',
  'rules.update': 'แก้ไขกฎแจ้งเตือน',
  'settings.thresholds': 'แก้ไขเกณฑ์อุณหภูมิ',
  'notifier.settings_update': 'ตั้งค่า Telegram',
  'notifier.test': 'ส่งข้อความทดสอบ Telegram',
  'notifier.summary_test': 'ส่งสรุปประจำวันทดสอบ Telegram',
  'calibration.start': 'เริ่มสอบเทียบเซนเซอร์',
  'calibration.point': 'บันทึกจุดสอบเทียบ',
  'calibration.apply': 'นำค่า offset ไปใช้',
  'calibration.discard': 'ยกเลิกการสอบเทียบ',
  'calibration.reset': 'คืนค่าเซนเซอร์เป็นข้อมูลดิบ (offset 0)',
  'reports.export': 'ส่งออกรายงาน',
  'incidents.request_technician': 'แจ้งช่าง',
  'incidents.resolve': 'ปิดเหตุการณ์ (ซ่อมแล้ว)',
  'incidents.notes': 'เพิ่มหมายเหตุเหตุการณ์',
};

export function actionLabel(action) {
  if (ACTION_LABEL[action]) return ACTION_LABEL[action];
  if (/^floorplan\..+\.upload$/.test(action)) return 'อัปโหลดไฟล์ผังห้อง';
  if (/^floorplan\..+\.delete$/.test(action)) return 'ลบไฟล์ผังห้อง';
  return null;
}

// Thai label only (every known code has its own label, see auditFilters.test); the code is the option's tooltip, and the visible
// text only for a code that has no label yet.
const actionOptionLabel = (code) => actionLabel(code) ?? code;

const detailValue = (v) => {
  if (Array.isArray(v)) return v.length ? v.join(', ') : '—'; // an empty list (e.g. no incidents closed) is not a blank
  const text = v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
  // a bare 12-hex string is a sensor MAC: show it with colons like every other page (lib/mac.js)
  return typeof text === 'string' ? text.replace(/(?<![0-9a-zA-Z_])[0-9a-f]{12}(?![0-9a-zA-Z_])/g, formatMac) : text;
};

// keys of the gateway install defaults (settings.gateway_install): never a raw camelCase name on screen
// ... and of the remote gateway actions (devices.gateway.remote.*): their result and the reason it failed
const DETAIL_KEY = {
  wifiSsid: 'Wi-Fi', wifiSsid2: 'Wi-Fi สำรอง', mqttHost: 'MQTT broker', mqttPort: 'พอร์ต MQTT',
  rawRows: 'ค่าดิบที่ลบ (แถว)', minuteRows: 'ค่ารายนาทีที่ลบ (แถว)', gateways: 'gateway ที่เคยได้ยิน', calibrations: 'รอบสอบเทียบที่ลบ',
  sensorId: 'เซนเซอร์', sessionId: 'รอบสอบเทียบ', pointId: 'จุด', previousOffset: 'offset เดิม (°C)', discardedSessions: 'รอบสอบเทียบที่ปิด', reason: 'เหตุผล',
  chatIdSet: 'กลุ่มหลัก', adminChatIdSet: 'กลุ่มผู้ดูแลระบบ', linkBaseUrl: 'ที่อยู่เว็บในลิงก์', notify_to: 'ส่งแจ้งเตือนไปที่', target: 'กลุ่มที่ทดสอบ',
  summaryEnabled: 'สรุปประจำวัน', summaryTime: 'เวลาส่งสรุป', summaryTo: 'ส่งสรุปไปที่',
  gateway: 'gateway', seconds: 'รอบส่งค่า (วินาที)', ssid: 'Wi-Fi', keptOld: 'เก็บ Wi-Fi เดิมเป็นสำรอง', version: 'รุ่นเฟิร์มแวร์', ok: 'ผล', error: 'สาเหตุ',
};
const REMOTE_ERROR = { no_reply: 'gateway ไม่ตอบ', rejected: 'gateway ไม่รับค่า', rate_limited: 'ส่งคำสั่งถี่เกินไป', unavailable: 'ระบบไม่ได้ต่อ MQTT' };
const TELEGRAM_GROUP = { main: 'กลุ่มหลัก', admin: 'กลุ่มผู้ดูแลระบบ', both: 'ทั้งสองกลุ่ม', none: 'ไม่ส่ง Telegram' };
const DETAIL_VALUE = {
  chatIdSet: (v) => (v ? 'ตั้งค่าแล้ว' : 'ล้างแล้ว'),
  adminChatIdSet: (v) => (v ? 'ตั้งค่าแล้ว' : 'ล้างแล้ว'),
  linkBaseUrl: (v) => (v === 'default' ? 'ใช้ค่าเริ่มต้นของโปรแกรม' : v),
  summaryEnabled: (v) => (v ? 'เปิด' : 'ปิด'),
  notify_to: (v) => TELEGRAM_GROUP[v] ?? detailValue(v),
  summaryTo: (v) => TELEGRAM_GROUP[v] ?? detailValue(v),
  target: (v) => TELEGRAM_GROUP[v] ?? detailValue(v),
  ok: (v) => (v ? 'สำเร็จ' : 'ไม่สำเร็จ'),
  keptOld: (v) => (v ? 'ใช่' : 'ไม่'),
  error: (v) => REMOTE_ERROR[v] ?? detailValue(v),
};

// settings.thresholds stores { from, to } = the saved range (+ coverage_min_pct since g1): "เดิม: 18–26 °C, ข้อมูลขั้นต่ำ 50% · ใหม่: …"
const isRange = (v) => v !== null && typeof v === 'object' && Number.isFinite(v.temp_min) && Number.isFinite(v.temp_max);
const rangeText = (v) => `${v.temp_min}–${v.temp_max} °C${Number.isFinite(v.coverage_min_pct) ? `, ข้อมูลขั้นต่ำ ${v.coverage_min_pct}%` : ''}`;

export function formatDetail(detail, sensorName) {
  if (!detail || typeof detail !== 'object') return detail ? String(detail) : '';
  if (isRange(detail.from) && isRange(detail.to)) return `เดิม: ${rangeText(detail.from)} · ใหม่: ${rangeText(detail.to)}`;
  // the server adds the sensor's name to rows that carry a sensorId: show it instead of the bare id; a round reads "#6"
  const named = { ...detail };
  if (named.sensorId != null) named.sensorId = sensorName || `#${named.sensorId}`;
  if (named.sessionId != null) named.sessionId = `#${named.sessionId}`;
  if (named.pointId != null) named.pointId = `#${named.pointId}`; // a record id, not "the n-th point of the round"
  return Object.entries(named)
    .filter(([, v]) => v !== '' && v !== null && v !== undefined) // an empty value says nothing (e.g. no fallback Wi-Fi)
    .map(([k, v]) => `${DETAIL_KEY[k] ?? k}: ${(DETAIL_VALUE[k] ?? detailValue)(v)}`)
    .join(' · ');
}

// Date inputs are Asia/Bangkok calendar days: from = start of that day, to = last millisecond of that day.

export default function AuditPage() {
  const [rows, setRows] = useState(null);
  const [more, setMore] = useState(true);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [action, setAction] = useState('');
  const [userId, setUserId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [options, setOptions] = useState({ actions: [], users: [] });
  const seq = useRef(0); // ignore responses of superseded requests (filters changed meanwhile)

  const dateError = fromDate && toDate && toDate < fromDate ? 'วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่มต้น' : null;
  const filtered = Boolean(action || userId || fromDate || toDate);

  useEffect(() => {
    let cancelled = false;
    apiFetch('/api/audit/filters')
      .then((d) => !cancelled && setOptions({ actions: d.actions ?? [], users: d.users ?? [] }))
      .catch(() => {}); // the dropdown still offers the known actions
    return () => {
      cancelled = true;
    };
  }, []);

  const actionCodes = useMemo(() => [...new Set([...Object.keys(ACTION_LABEL), ...options.actions])], [options.actions]);

  const load = useCallback(async (before) => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ limit: String(PAGE) });
      if (before !== undefined) q.set('before', String(before));
      if (action) q.set('action', action);
      if (userId) q.set('user_id', userId);
      if (fromDate) q.set('from', String(dayStartMs(fromDate)));
      if (toDate) q.set('to', String(dayEndMs(toDate)));
      const d = await apiFetch(`/api/audit?${q}`);
      if (mine !== seq.current) return;
      const got = d.entries ?? [];
      setRows((prev) => (before === undefined ? got : [...(prev ?? []), ...got]));
      setMore(got.length === PAGE);
    } catch (err) {
      if (mine === seq.current) setError(errorMessage(err));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [action, userId, fromDate, toDate]);

  useEffect(() => {
    if (!dateError) load();
  }, [load, dateError]);

  function clearFilters() {
    setAction('');
    setUserId('');
    setFromDate('');
    setToDate('');
  }

  // The backend joins users into each entry, so staff (who cannot call /api/users) still see names.
  const userName = (r) => {
    if (r.user_id == null) return 'ระบบ';
    if (!r.username) return `#${r.user_id}`;
    return r.display_name && r.display_name !== r.username ? `${r.display_name} (${r.username})` : r.username;
  };

  return (
    <div className="space-y-4">
      <PageHeader title="บันทึกการใช้งาน" description="ใครทำอะไรในระบบ เมื่อไร (audit log) เรียงจากล่าสุด" />
      <section className="bg-white rounded-xl shadow p-4" aria-label="ตัวกรอง">
        <div className="flex flex-wrap items-start gap-4">
          <Field label="การกระทำ" className="min-w-[14rem]">
            <select value={action} onChange={(e) => setAction(e.target.value)} className={inputClass}>
              <option value="">ทั้งหมด</option>
              {actionCodes.map((c) => (
                <option key={c} value={c} title={c}>{actionOptionLabel(c)}</option>
              ))}
            </select>
          </Field>
          <Field label="ผู้ใช้" className="min-w-[12rem]">
            <select value={userId} onChange={(e) => setUserId(e.target.value)} className={inputClass}>
              <option value="">ทั้งหมด</option>
              {options.users.map((u) => (
                <option key={u.id} value={String(u.id)}>{u.display_name || u.username} ({u.username})</option>
              ))}
            </select>
          </Field>
          <Field label="ตั้งแต่วันที่">
            <ThaiDatePicker value={fromDate} onChange={setFromDate} clearable />
          </Field>
          <Field label="ถึงวันที่" error={dateError}>
            <ThaiDatePicker value={toDate} onChange={setToDate} clearable />
          </Field>
          {filtered && (
            <button type="button" onClick={clearFilters} className={`mt-6 ${btnSecondary}`}>
              ล้างตัวกรอง
            </button>
          )}
        </div>
      </section>
      {error && <Notice tone="error" onRetry={() => load()}>{error}</Notice>}
      <section className="bg-white rounded-xl shadow p-4">
        {dateError ? (
          <EmptyState title="ตัวกรองไม่ถูกต้อง">แก้ช่วงวันที่ให้ถูกต้องก่อน จึงจะแสดงบันทึก</EmptyState>
        ) : rows === null ? (
          !error && <LoadingState />
        ) : rows.length === 0 ? (
          <EmptyState title={filtered ? 'ไม่พบบันทึกที่ตรงกับตัวกรอง' : 'ยังไม่มีบันทึก'} />
        ) : (
          <table className="data-table table-stack">
            <thead>
              <tr><th>เวลา</th><th>ผู้ใช้</th><th>การกระทำ</th><th>รายละเอียด</th><th>IP</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const label = actionLabel(r.action);
                return (
                  <tr key={r.id} className={`align-top ${r.action === 'auth.login_failed' ? 'bg-amber-50/60' : ''}`}>
                    <td data-label="เวลา" className="whitespace-nowrap">{formatDateTime(r.at)}</td>
                    <td data-label="ผู้ใช้">{userName(r)}</td>
                    <td data-label="การกระทำ">
                      <div className="text-right sm:text-left">
                        {label ? <span title={r.action}>{label}</span> : <code>{r.action}</code>}
                      </div>
                    </td>
                    <td data-label="รายละเอียด" className="[overflow-wrap:anywhere] text-slate-600">{formatDetail(r.detail, r.sensor_name)}</td>
                    <td data-label="IP" className="text-slate-500">{r.ip ?? '-'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {!dateError && rows !== null && more && (
          <button type="button" disabled={loading} onClick={() => load(rows.at(-1)?.id)} className={`mt-3 ${btnSecondary}`}>
            โหลดเพิ่ม
          </button>
        )}
      </section>
    </div>
  );
}
