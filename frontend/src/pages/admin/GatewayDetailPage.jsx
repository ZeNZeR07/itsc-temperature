import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { TELE_PERIOD, validateWifiValue } from '../../../../shared/tasmota.js';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { NO_DATA, formatAgo, formatDateTime } from '../../lib/format.js';
import { fwLabel, gwLabel, isPending } from '../../lib/gateways.js';
import { installErrorMessage } from '../../lib/gatewayInstall/messages.js';
import { useSystemStatus } from '../../hooks/useSystemStatus.js';
import PageHeader from '../../components/PageHeader.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import Notice from '../../components/Notice.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import Field, { inputClass } from '../../components/Field.jsx';
import { ConfirmDialog } from '../../components/ConfirmDialog.jsx';
import { toast } from '../../components/Toast.jsx';
import { btnRow, btnSecondary } from '../../components/buttons.js';

// Thai text for the codes the remote-settings endpoints answer with.
const REMOTE_ERRORS = {
  no_reply: 'gateway ไม่ตอบภายในเวลาที่กำหนด — gateway อาจออฟไลน์ หรือไม่ได้รับคำสั่ง (ไม่ทราบว่าคำสั่งถูกใช้แล้วหรือยัง ลองรีเฟรชสถานะ)',
  unavailable: 'ระบบยังไม่ได้เชื่อมต่อ MQTT broker จึงส่งคำสั่งไม่ได้',
  rate_limited: 'ส่งคำสั่งถี่เกินไป — รอสักครู่ (จำกัดต่อ gateway ต่อนาที) แล้วลองใหม่',
  rejected: 'gateway ตอบกลับมาด้วยค่าที่ไม่ตรงกับที่ขอ',
  firmware_missing: 'ยังไม่มีไฟล์ firmware บนเซิร์ฟเวอร์ — รัน npm run fetch-firmware -w backend ก่อน',
  ota_url_too_long: 'ที่อยู่ดาวน์โหลด firmware ยาวเกิน 100 ตัวอักษร (ข้อจำกัดของ Tasmota) — ตั้ง FIRMWARE_PUBLIC_URL ให้สั้นลง',
  no_password: 'gateway นี้ยังไม่มีรหัสผ่าน MQTT — สร้างรหัสผ่านที่หน้า Gateway ก่อน',
  current_ssid_unknown: 'อ่านชื่อ Wi-Fi ปัจจุบันจาก gateway ไม่ได้ — กดรีเฟรชสถานะก่อน',
  validation_error: 'ข้อมูลที่กรอกไม่ถูกต้อง',
};
const remoteError = (err) => REMOTE_ERRORS[err?.body?.error] ?? errorMessage(err);

const fmtUptime = (s) => {
  if (s == null) return '—';
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d} วัน ${h} ชม.` : h > 0 ? `${h} ชม. ${m} นาที` : `${m} นาที`;
};
const signalText = (st) => {
  if (st.signalDbm == null && st.rssiPct == null) return '—';
  return [st.signalDbm != null ? `${st.signalDbm} dBm` : null, st.rssiPct != null ? `${st.rssiPct}%` : null].filter(Boolean).join(' · ');
};

function Row({ label, value, action, hint }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-slate-800">{label}</p>
        <p className="text-sm text-slate-600 break-words">{value}</p>
        {hint && <p className="text-xs text-slate-500">{hint}</p>}
      </div>
      <div className="flex items-center gap-2">{action}</div>
    </li>
  );
}

function WifiDialog({ gateway, status, onClose, onDone }) {
  const [f, setF] = useState({ ssid: '', password: '', oldPassword: '', noFallback: false });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  async function submit() {
    const errs = {};
    const s = validateWifiValue('ssid', f.ssid);
    if (s) errs.ssid = installErrorMessage(s);
    const p = validateWifiValue('password', f.password);
    if (p) errs.password = installErrorMessage(p);
    if (!f.noFallback) {
      const o = validateWifiValue('password', f.oldPassword);
      if (o) errs.oldPassword = installErrorMessage(o);
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setError(null);
    try {
      const body = { ssid: f.ssid, password: f.password, keepOld: f.noFallback ? null : { password: f.oldPassword } };
      const r = await apiFetch(`/api/gateways/${gateway.id}/remote/wifi`, { method: 'POST', body });
      toast(`ส่งคำสั่งเปลี่ยน Wi-Fi เป็น “${f.ssid}” แล้ว${r.keptOld ? ` (เก็บ “${r.previousSsid}” ไว้เป็น Wi-Fi สำรอง)` : ''}`);
      onDone();
    } catch (err) {
      setError(remoteError(err));
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog title={`เปลี่ยน Wi-Fi ของ “${gwLabel(gateway)}”`} confirmLabel="เปลี่ยน Wi-Fi" busy={busy} onConfirm={submit} onCancel={() => !busy && onClose()} autoFocusConfirm={false}>
      <div className="space-y-3 text-sm">
        <Notice tone="warning">
          <strong>เสี่ยง:</strong> ถ้าพิมพ์ชื่อหรือรหัสผ่านผิด gateway จะหลุดจากระบบและต้องไปตั้งค่าใหม่ผ่าน USB ที่หน้างาน
          ระบบจึงเก็บ Wi-Fi เดิม{status?.ssid ? ` (“${status.ssid}”)` : ''} ไว้เป็น Wi-Fi สำรองให้ — gateway จะลองอันใหม่ก่อน แล้วกลับไปใช้อันเดิมถ้าต่อไม่ได้
        </Notice>
        <Field label="ชื่อ Wi-Fi ใหม่ (SSID)" error={errors.ssid}><input className={inputClass} value={f.ssid} onChange={set('ssid')} autoComplete="off" /></Field>
        <Field label="รหัสผ่าน Wi-Fi ใหม่" error={errors.password}><input type="password" className={inputClass} value={f.password} onChange={set('password')} autoComplete="new-password" /></Field>
        {!f.noFallback && (
          <Field label="รหัสผ่านของ Wi-Fi เดิม (ไว้เก็บเป็นสำรอง)" error={errors.oldPassword} hint="Tasmota อ่านรหัสผ่านเดิมกลับมาไม่ได้ จึงต้องกรอกให้">
            <input type="password" className={inputClass} value={f.oldPassword} onChange={set('oldPassword')} autoComplete="off" />
          </Field>
        )}
        <label className="flex items-center gap-2 text-slate-700">
          <input type="checkbox" checked={f.noFallback} onChange={set('noFallback')} />
          ไม่เก็บ Wi-Fi เดิมไว้เป็นสำรอง (ไม่แนะนำ — ผิดแล้วกลับไม่ได้)
        </label>
        <p className="text-xs text-slate-500">รหัสผ่าน Wi-Fi ถูกส่งต่อไปยัง gateway ผ่าน MQTT เท่านั้น ระบบไม่เก็บและไม่บันทึกลงบันทึกการใช้งาน (ถ้า MQTT ไม่ได้เข้ารหัส TLS ให้ทำเมื่อเครือข่ายเชื่อถือได้)</p>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </ConfirmDialog>
  );
}

export default function GatewayDetailPage() {
  const id = Number(useParams().id);
  const { s, error: loadError, load: loadStatus } = useSystemStatus();
  const [remote, setRemote] = useState(null);
  const [remoteLoadError, setRemoteLoadError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [statusError, setStatusError] = useState(null);
  const [error, setError] = useState(null);
  const [busyAction, setBusyAction] = useState(null);
  const [editing, setEditing] = useState(null); // 'name' | 'tele'
  const [draft, setDraft] = useState('');
  const [dialog, setDialog] = useState(null); // 'restart' | 'upgrade' | 'wifi' | 'mqtt'

  const gateway = s?.gateways?.find((g) => g.id === id) ?? null;
  const loadRemote = useCallback(() => {
    apiFetch(`/api/gateways/${id}/remote`).then((d) => { setRemote(d); setRemoteLoadError(null); }).catch((err) => setRemoteLoadError(remoteError(err)));
  }, [id]);
  useEffect(() => { loadRemote(); }, [loadRemote]);

  async function refreshStatus() {
    setRefreshing(true);
    setStatusError(null);
    try {
      const d = await apiFetch(`/api/gateways/${id}/remote/refresh`, { method: 'POST', body: {} });
      setRemote((r) => ({ ...r, status: d.status }));
      loadStatus();
    } catch (err) {
      setStatusError(remoteError(err));
    } finally {
      setRefreshing(false);
    }
  }

  // runs one remote action; the result toast text comes from `done`
  async function run(key, call, done) {
    setError(null);
    setBusyAction(key);
    try {
      const r = await call();
      toast(typeof done === 'function' ? done(r) : done);
      loadRemote();
      loadStatus();
      return true;
    } catch (err) {
      setError(remoteError(err));
      return false;
    } finally {
      setBusyAction(null);
    }
  }

  const post = (path, body = {}) => apiFetch(`/api/gateways/${id}/remote/${path}`, { method: 'POST', body });

  const back = <Link to="/admin/gateways" className="text-sm text-sky-700 hover:underline">← Gateway ทั้งหมด</Link>;
  if (!s || !remote) {
    return (
      <div className="space-y-4">
        {back}
        {(loadError || remoteLoadError) ? <Notice tone="error" onRetry={() => { loadStatus(); loadRemote(); }}>{loadError ?? remoteLoadError}</Notice> : <LoadingState />}
      </div>
    );
  }
  if (!gateway) {
    return (
      <div className="space-y-4">
        {back}
        <Notice tone="error">ไม่พบ gateway นี้ (อาจถูกลบไปแล้ว)</Notice>
      </div>
    );
  }

  const st = remote.status;
  const pinned = remote.firmware.version;
  const fwOk = st?.version ? st.version.startsWith(pinned) : null;
  const waiting = isPending(gateway);
  const canSend = remote.available && !waiting; // a gateway that never connected has nobody listening on cmnd/
  // why a button is grey (P15): the common reason is also the notice at the top, so per button it is only a tooltip
  const noSend = !remote.available ? 'ต้องเชื่อมต่อ MQTT broker ก่อน' : waiting ? 'ต้องรอให้ gateway เชื่อมต่อระบบก่อน' : undefined;
  const otaWhy = !remote.firmware.otaReady ? 'ยังไม่มีไฟล์ firmware บนเซิร์ฟเวอร์' : undefined;
  const mqttWhy = !gateway.mqtt?.hasPassword ? 'ต้องมีรหัสผ่าน MQTT ของ gateway นี้ก่อน' : remote.mqttPendingAt != null ? 'กำลังรอ gateway ต่อกลับด้วยรหัสใหม่อยู่' : undefined;
  const noStatus = waiting ? 'ไม่มีข้อมูลเพราะ gateway รอติดตั้ง' : !remote.available || !gateway.online ? 'ไม่มีข้อมูลเพราะ gateway ออฟไลน์' : 'ยังไม่ได้ขอสถานะ — กด “รีเฟรชสถานะ” เพื่อดึงข้อมูลจากตัว gateway';

  async function saveEdit(e) {
    e.preventDefault();
    if (editing === 'name') {
      const name = draft.trim();
      if (!name) return setError('กรุณากรอกชื่อ gateway');
      if (await run('name', () => apiFetch(`/api/gateways/${id}`, { method: 'PATCH', body: { name } }), `ตั้งชื่อ gateway เป็น “${name}” แล้ว`)) setEditing(null);
    } else {
      const seconds = Number(draft);
      if (!Number.isInteger(seconds) || seconds < TELE_PERIOD.min || seconds > TELE_PERIOD.max) {
        return setError(`รอบส่งค่าต้องเป็นจำนวนเต็ม ${TELE_PERIOD.min}–${TELE_PERIOD.max} วินาที`);
      }
      if (await run('tele', () => post('tele-period', { seconds }), `ตั้งรอบส่งค่าเป็น ${seconds} วินาทีแล้ว`)) setEditing(null);
    }
  }

  const editForm = (label, unit, extra) => (
    <form onSubmit={saveEdit} className="flex flex-wrap items-center gap-1">
      <input aria-label={label} autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-sm" {...extra} />
      {unit && <span className="text-sm text-slate-600">{unit}</span>}
      <button type="submit" className={btnRow} disabled={busyAction != null}>บันทึก</button>
      <button type="button" className={btnRow} onClick={() => { setEditing(null); setError(null); }}>ยกเลิก</button>
    </form>
  );

  return (
    <div className="space-y-4" data-testid="gateway-detail">
      {back}
      <PageHeader title={gwLabel(gateway)} description={`Topic ${gateway.topic}`} />
      {error && <Notice tone="error">{error}</Notice>}
      {!remote.available && <Notice tone="warning">ระบบยังไม่ได้เชื่อมต่อ MQTT broker — ส่งคำสั่งถึง gateway ไม่ได้ในตอนนี้</Notice>}
      {remote.available && waiting && (
        <Notice tone="info">gateway นี้ยังไม่เคยเชื่อมต่อระบบ — ส่งคำสั่งจากระยะไกลไม่ได้ ติดตั้งและตั้งค่าผ่าน USB ที่หน้า <Link to="/admin/gateways/install" className="underline">ติดตั้ง gateway</Link> (เลือก gateway นี้จากรายการ)</Notice>
      )}

      <section className="rounded-xl bg-white p-4 shadow space-y-3" data-testid="gateway-status">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-base font-semibold text-slate-900">สถานะ</h2>
          <button type="button" className={btnSecondary} onClick={refreshStatus} disabled={refreshing || !canSend} title={noSend}>{refreshing ? 'กำลังขอสถานะ…' : 'รีเฟรชสถานะ'}</button>
        </div>
        {statusError && <Notice tone="error" onRetry={refreshStatus}><span data-testid="status-error">{statusError}</span></Notice>}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
          <div><dt className="text-slate-500">สถานะ</dt><dd>{waiting ? <StatusBadge tone="info">รอติดตั้ง</StatusBadge> : <StatusBadge tone={gateway.online ? 'ok' : 'danger'}>{gateway.online ? 'ออนไลน์' : 'ออฟไลน์'}</StatusBadge>}</dd></div>
          <div><dt className="text-slate-500">เห็นล่าสุด</dt><dd>{gateway.last_seen ? `${formatDateTime(gateway.last_seen)} (${formatAgo(gateway.last_seen)})` : 'ยังไม่เคยส่งข้อมูล'}</dd></div>
          <div><dt className="text-slate-500">ได้ยินเซนเซอร์</dt><dd>{gateway.sensorsHeard ?? 0} ตัว</dd></div>
          <div><dt className="text-slate-500">รหัสผ่าน MQTT</dt><dd>{gateway.mqtt?.hasPassword ? <StatusBadge tone="ok">ตั้งแล้ว</StatusBadge> : <StatusBadge tone="warning">ยังไม่ตั้ง</StatusBadge>}</dd></div>
          {st && (
            <>
              <div><dt className="text-slate-500">IP</dt><dd>{st.ip ?? '—'}</dd></div>
              <div>
                <dt className="text-slate-500">เฟิร์มแวร์</dt>
                <dd>{fwLabel(st.version) ?? '—'} {fwOk === true && <StatusBadge tone="ok">ตรงกับรุ่นของระบบ</StatusBadge>}{fwOk === false && <StatusBadge tone="warning">ควรอัปเดต</StatusBadge>}</dd>
              </div>
              <div><dt className="text-slate-500">Wi-Fi</dt><dd>{st.ssid ? `${st.ssid} · ${signalText(st)}` : '—'}</dd></div>
              <div><dt className="text-slate-500">เปิดมาแล้ว</dt><dd>{fmtUptime(st.uptimeS)}</dd></div>
            </>
          )}
        </dl>
        {/* one line instead of four "—" (P15) */}
        {!st && !statusError && <p className="text-sm text-slate-500" data-testid="no-status">IP · เฟิร์มแวร์ · Wi-Fi · เวลาที่เปิดมา: {noStatus}</p>}
        {st && <p className="text-xs text-slate-500">ข้อมูลจาก gateway เมื่อ {formatDateTime(st.at)}</p>}
      </section>

      {remote.mqttPendingAt != null && (
        <Notice tone="warning">
          <span data-testid="mqtt-pending">
            กำลังรอ gateway ต่อกลับด้วยรหัสผ่าน MQTT ใหม่ (ส่งคำสั่งเมื่อ {formatDateTime(remote.mqttPendingAt)}) —
            broker ในตัว (โหมดทดลอง) รับทั้งรหัสเดิมและรหัสใหม่ จนกว่า gateway จะต่อด้วยรหัสใหม่ได้ ส่วน Mosquitto
            หลังรัน <code>export-mqtt</code> ไฟล์ passwd จะมีเฉพาะรหัสใหม่ รหัสเดิมใช้ไม่ได้ทันที
          </span>
          {' '}
          <button type="button" className={btnRow} onClick={() => run('mqtt-cancel', () => apiFetch(`/api/gateways/${id}/remote/mqtt-password`, { method: 'DELETE' }), (r) => (r.cancelled ? 'ยกเลิกการเปลี่ยนรหัสแล้ว — gateway ที่ยังใช้รหัสเดิมต่อได้ (ถ้าใช้ Mosquitto รัน export-mqtt อีกครั้ง)' : 'ยกเลิกไม่ได้แล้ว — gateway ต่อด้วยรหัสใหม่สำเร็จไปก่อนหน้านี้'))}>ยกเลิกการเปลี่ยนรหัส</button>
        </Notice>
      )}

      <section className="rounded-xl bg-white p-4 shadow">
        <h2 className="text-base font-semibold text-slate-900">ตั้งค่า</h2>
        <ul className="mt-1 divide-y divide-slate-100" data-testid="gateway-settings">
          <Row label="ชื่อ" value={editing === 'name' ? editForm('ชื่อ gateway', null, { maxLength: 64 }) : gwLabel(gateway)}
            action={editing !== 'name' && <button type="button" className={btnRow} onClick={() => { setEditing('name'); setDraft(gwLabel(gateway)); }}>ตั้งชื่อ</button>}
            hint={editing === 'name' ? null : 'ชื่อที่แสดงในระบบ (Topic ของ gateway เปลี่ยนไม่ได้)'} />
          <Row label="รอบส่งค่า"
            value={editing === 'tele' ? editForm('รอบส่งค่า (วินาที)', 'วินาที', { inputMode: 'numeric', size: 6 }) : st?.telePeriod != null ? `ทุก ${st.telePeriod} วินาที` : NO_DATA}
            action={editing !== 'tele' && <button type="button" className={btnRow} disabled={!canSend} title={noSend} onClick={() => { setEditing('tele'); setDraft(String(st?.telePeriod ?? TELE_PERIOD.default)); }}>เปลี่ยน</button>}
            hint={editing === 'tele' ? `${TELE_PERIOD.min}–${TELE_PERIOD.max} วินาที` : null} />
          <Row label="เฟิร์มแวร์" value={`รุ่นที่ระบบกำหนด: Tasmota ${pinned}`}
            action={<button type="button" className={btnRow} disabled={!canSend || !remote.firmware.otaReady || busyAction != null} title={noSend ?? otaWhy} onClick={() => setDialog('upgrade')}>อัปเดต</button>}
            hint={remote.firmware.otaReady ? null : 'ยังไม่มีไฟล์ firmware บนเซิร์ฟเวอร์ (npm run fetch-firmware -w backend)'} />
          <Row label="Wi-Fi" value={st?.ssid ?? NO_DATA}
            action={<button type="button" className={btnRow} disabled={!canSend} title={noSend} onClick={() => setDialog('wifi')}>เปลี่ยน</button>} />
          <Row label="รหัสผ่าน MQTT" value={gateway.mqtt?.hasPassword ? `ตั้งเมื่อ ${formatDateTime(gateway.mqtt.setAt)}` : 'ยังไม่ตั้ง'}
            action={<button type="button" className={btnRow} disabled={!canSend || !gateway.mqtt?.hasPassword || remote.mqttPendingAt != null} title={noSend ?? mqttWhy} onClick={() => setDialog('mqtt')}>ส่งรหัสใหม่ให้ gateway</button>}
            hint={canSend ? mqttWhy : null} />
          <Row label="รีสตาร์ท" value="สั่งให้ gateway บูตใหม่ (ออฟไลน์ประมาณครึ่งนาที)"
            action={<button type="button" className={btnRow} disabled={!canSend || busyAction != null} title={noSend} onClick={() => setDialog('restart')}>รีสตาร์ท</button>} />
        </ul>
        <p className="mt-2 text-xs text-slate-500">ลบ gateway หรือสร้างรหัสผ่าน MQTT เองทำที่หน้า <Link to="/admin/gateways" className="text-sky-700 underline">Gateway</Link> (เมนู “⋯”) · gateway ที่ต่อ Wi-Fi ไม่ได้ตั้งค่าใหม่ผ่าน USB ที่หน้า <Link to="/admin/gateways/install" className="text-sky-700 underline">ติดตั้ง gateway</Link></p>
      </section>

      {dialog === 'restart' && (
        <ConfirmDialog title={`รีสตาร์ท “${gwLabel(gateway)}”?`} tone="primary" confirmLabel="รีสตาร์ท" busy={busyAction === 'restart'}
          message="gateway จะบูตใหม่และออฟไลน์ประมาณครึ่งนาที ข้อมูลเซนเซอร์ช่วงนั้นจะขาด"
          onCancel={() => setDialog(null)}
          onConfirm={async () => { await run('restart', () => post('restart'), 'ส่งคำสั่งรีสตาร์ทแล้ว'); setDialog(null); }} />
      )}
      {dialog === 'upgrade' && (
        <ConfirmDialog title={`อัปเดตเฟิร์มแวร์ “${gwLabel(gateway)}”?`} tone="primary" confirmLabel="อัปเดตเฟิร์มแวร์" busy={busyAction === 'upgrade'}
          message={`gateway จะดาวน์โหลด Tasmota ${pinned} จากเซิร์ฟเวอร์นี้ (${remote.otaUrl}) แล้วรีสตาร์ท ใช้เวลาราว 1–2 นาที ห้ามตัดไฟ ถ้า gateway เข้าถึงที่อยู่นี้ไม่ได้ การอัปเดตจะไม่เกิดขึ้นและ gateway ใช้ของเดิมต่อ`}
          onCancel={() => setDialog(null)}
          onConfirm={async () => { await run('upgrade', () => post('upgrade'), `ส่งคำสั่งอัปเดตเป็น Tasmota ${pinned} แล้ว — รอสักครู่แล้วกดรีเฟรชสถานะ`); setDialog(null); }} />
      )}
      {dialog === 'mqtt' && (
        <ConfirmDialog title={`ส่งรหัสผ่าน MQTT ใหม่ให้ “${gwLabel(gateway)}”?`} tone="primary" confirmLabel="ส่งรหัสใหม่" busy={busyAction === 'mqtt'}
          onCancel={() => setDialog(null)}
          onConfirm={async () => { await run('mqtt', () => post('mqtt-password'), 'ส่งรหัสผ่านใหม่ให้ gateway แล้ว — รอ gateway ต่อกลับ'); setDialog(null); }}>
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
            <li>ระบบสร้างรหัสใหม่และส่งให้ gateway โดยตรง (ไม่แสดงให้ใคร ไม่ต้องพิมพ์เอง) gateway จะต่อ MQTT ใหม่</li>
            <li><strong>broker ในตัว (โหมดทดลอง):</strong> รับทั้งรหัสเดิมและรหัสใหม่ จนกว่า gateway จะต่อด้วยรหัสใหม่ได้ แล้วรหัสใหม่จึงเป็นรหัสเดียว — ถ้า gateway ไม่กลับมา กด “ยกเลิกการเปลี่ยนรหัส” ได้ รหัสเดิมไม่หาย</li>
            <li><strong>Mosquitto:</strong> ต้องรัน <code>npm run export-mqtt -w backend</code> แล้วรีสตาร์ท broker ไฟล์ passwd จะมี<strong>เฉพาะรหัสใหม่</strong> (รหัสเดิมใช้ไม่ได้ตั้งแต่นั้น) ถ้า gateway ต่อไม่ได้ ให้กด “ยกเลิกการเปลี่ยนรหัส” แล้วรัน export-mqtt อีกครั้งเพื่อคืนรหัสเดิม หรือใช้ “ตั้งค่าใหม่ผ่าน USB”</li>
          </ul>
        </ConfirmDialog>
      )}
      {dialog === 'wifi' && <WifiDialog gateway={gateway} status={st} onClose={() => setDialog(null)} onDone={() => { setDialog(null); loadRemote(); loadStatus(); }} />}
    </div>
  );
}

