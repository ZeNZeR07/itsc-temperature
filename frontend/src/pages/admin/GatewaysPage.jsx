import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmDialog, useConfirm } from '../../components/ConfirmDialog.jsx';
import { toast } from '../../components/Toast.jsx';
import { useCanEdit } from '../../auth/useCanEdit.js';
import { useSystemStatus } from '../../hooks/useSystemStatus.js';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatAgo, formatDateTime } from '../../lib/format.js';
import { TOPIC_RE, gwLabel, isPending, sortGateways } from '../../lib/gateways.js';
import PageHeader from '../../components/PageHeader.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import Notice from '../../components/Notice.jsx';
import RowMenu from '../../components/RowMenu.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';

import { btnPrimary, btnSecondary, btnRow as smallBtn } from '../../components/buttons.js';

// The generated MQTT password: shown right after creating it and never again (the server keeps only a hash).
function SecretPanel({ secret, onClose }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(secret.password);
      toast('คัดลอกรหัสผ่านแล้ว');
    } catch {
      toast('คัดลอกอัตโนมัติไม่ได้ — เลือกข้อความรหัสผ่านแล้วกด Ctrl+C', 'error');
    }
  }
  return (
    <div data-testid="mqtt-secret" className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2 text-sm">
      <p className="font-medium text-amber-900">รหัสผ่าน MQTT ของ gateway “{secret.username}”</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-slate-600">Username</dt><dd><code className="break-all">{secret.username}</code></dd>
        <dt className="text-slate-600">Password</dt><dd><code className="break-all select-all font-semibold">{secret.password}</code></dd>
      </dl>
      <p className="text-xs text-amber-900">แสดงครั้งเดียว — ระบบเก็บแค่ค่าแฮช ปิดหน้าต่างนี้แล้วจะดูรหัสผ่านไม่ได้อีก (ถ้าลืมให้สร้างรหัสผ่านใหม่) ใส่ค่าสองตัวนี้ใน Tasmota ตามคู่มือ docs/gateway-install.md</p>
      <div className="flex gap-2">
        <button type="button" className={smallBtn} onClick={copy}>คัดลอกรหัสผ่าน</button>
        <button type="button" className={smallBtn} onClick={onClose}>ปิด</button>
      </div>
    </div>
  );
}

// "ลบ gateway": no way back, so the admin types the gateway's name first.
function DeleteDialog({ gateway, onClose, onDone }) {
  const name = gwLabel(gateway);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/gateways/${gateway.id}`, { method: 'DELETE' });
      toast(`ลบ gateway “${name}” แล้ว`);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      title={`ลบ gateway “${name}”`}
      confirmLabel="ยืนยันลบ gateway"
      autoFocusConfirm={false}
      busy={busy || typed !== name}
      onConfirm={confirm}
      onCancel={() => !busy && onClose()}
    >
      <div className="space-y-2 text-sm text-slate-700">
        <ul className="list-disc pl-5">
          <li>รหัสผ่าน MQTT ของ gateway นี้ถูกเพิกถอน — ส่งข้อมูลเข้าระบบไม่ได้อีก</li>
          <li>เซนเซอร์ที่เคยผูกกับ gateway นี้จะไม่ผูกกับตัวไหน จนกว่า gateway อื่นจะได้ยินอีกครั้ง</li>
          <li>เหตุการณ์ที่ยังเปิดอยู่ของ gateway นี้จะถูกปิดอัตโนมัติ (ไม่ส่ง Telegram)</li>
        </ul>
        <p className="font-medium text-red-700">ลบแล้วเรียกคืนไม่ได้ — ถ้าอยากใช้อีกต้องเพิ่ม gateway ใหม่และสร้างรหัสผ่านใหม่</p>
        <label className="block">
          <span className="mb-1 block">พิมพ์ชื่อ gateway เพื่อยืนยัน</span>
          <input type="text" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={name} autoComplete="off" autoFocus
            className="w-full rounded border border-slate-300 px-2 py-1.5" />
        </label>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </ConfirmDialog>
  );
}

// All gateway management: add, MQTT password, rename, delete. Admin full, staff read-only.
// t14 (install + settings pages) hangs under /admin/gateways/:id; the firmware / IP columns show up as soon as the server sends them.
export default function GatewaysPage() {
  const { s, error: loadError, load, busy } = useSystemStatus();
  const canEdit = useCanEdit();
  const [confirm, confirmDialog] = useConfirm();
  const [editing, setEditing] = useState(null); // { id, name }
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(null); // { topic, name } while the add form is open
  const [secret, setSecret] = useState(null); // { username, password } right after generating
  const [deleting, setDeleting] = useState(null); // the gateway whose delete dialog is open
  useEffect(() => () => setSecret(null), []);

  async function call(url, options, done) {
    setError(null);
    try {
      await apiFetch(url, options);
      toast(done);
      await load();
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    }
  }

  async function makePassword(g) {
    if (g.mqtt?.hasPassword) {
      const yes = await confirm({
        title: `สร้างรหัสผ่าน MQTT ใหม่ให้ “${gwLabel(g)}”?`,
        message: 'รหัสผ่านเดิมจะใช้ไม่ได้ทันทีที่ gateway เชื่อมต่อครั้งถัดไป ต้องนำรหัสผ่านใหม่ไปใส่ใน Tasmota ของ gateway ตัวนี้ก่อน ไม่เช่นนั้นข้อมูลจะหยุดเข้า',
        confirmLabel: 'สร้างรหัสผ่านใหม่',
      });
      if (!yes) return;
    }
    setError(null);
    try {
      const d = await apiFetch(`/api/gateways/${g.id}/mqtt-password`, { method: 'POST', body: {} });
      setSecret({ username: d.username, password: d.password });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function addGateway(e) {
    e.preventDefault();
    const topic = adding.topic.trim();
    if (!TOPIC_RE.test(topic)) return setError('Topic ใช้ได้เฉพาะตัวอักษรอังกฤษ ตัวเลข _ และ - (ไม่เกิน 64 ตัว ไม่มีช่องว่าง) และต้องตรงกับ Topic ที่ตั้งใน Tasmota');
    const name = adding.name.trim();
    if (await call('/api/gateways', { method: 'POST', body: name ? { topic, name } : { topic } }, `เพิ่ม gateway “${name || topic}” แล้ว — กด “สร้างรหัสผ่าน MQTT” ต่อได้เลย`)) setAdding(null);
  }

  async function saveName(e) {
    e.preventDefault();
    const name = editing.name.trim();
    if (!name) return setError('กรุณากรอกชื่อ gateway');
    if (await call(`/api/gateways/${editing.id}`, { method: 'PATCH', body: { name } }, `ตั้งชื่อ gateway เป็น “${name}” แล้ว`)) setEditing(null);
  }

  const header = (
    <PageHeader
      title="Gateway"
      description={canEdit ? 'ตัวรับสัญญาณเซนเซอร์ที่ส่งข้อมูลเข้าระบบ — คลิกชื่อเพื่อดูสถานะและตั้งค่าจากระยะไกล · ติดตั้ง gateway ใหม่ผ่าน USB ได้จากหน้านี้' : 'ตัวรับสัญญาณเซนเซอร์ที่ส่งข้อมูลเข้าระบบ (ดูอย่างเดียว)'}
      actions={(
        <>
          {canEdit && <Link to="/admin/gateways/install" className={btnPrimary}>ติดตั้ง gateway</Link>}
          {canEdit && !adding && <button type="button" className={btnSecondary} onClick={() => setAdding({ topic: '', name: '' })}>เพิ่ม gateway</button>}
          <button type="button" onClick={load} disabled={busy} className={btnSecondary}>รีเฟรช</button>
        </>
      )}
    />
  );

  if (!s) {
    return (
      <div className="space-y-4">
        {header}
        {loadError ? <Notice tone="error" onRetry={load}>{loadError}</Notice> : <LoadingState />}
      </div>
    );
  }

  const gateways = sortGateways(s.gateways ?? []);
  const online = gateways.filter((g) => g.online).length;
  const pending = gateways.filter(isPending).length;
  const showFirmware = gateways.some((g) => g.firmware);
  const showIp = gateways.some((g) => g.ip);

  return (
    <div className="space-y-4" data-testid="gateways-page">
      {header}
      {loadError && <Notice tone="error" onRetry={load}>{loadError}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {secret && <SecretPanel secret={secret} onClose={() => setSecret(null)} />}
      {canEdit && adding && (
        <form onSubmit={addGateway} className="flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-3">
          <label className="text-xs text-slate-600">Topic ของ gateway
            <input aria-label="Topic ของ gateway" autoFocus value={adding.topic} maxLength={64} placeholder="เช่น esp32_lab1"
              onChange={(e) => setAdding({ ...adding, topic: e.target.value })} className="mt-0.5 block rounded border border-slate-300 px-2 py-1 text-sm" />
          </label>
          <label className="text-xs text-slate-600">ชื่อเรียก (ไม่บังคับ)
            <input aria-label="ชื่อเรียก gateway" value={adding.name} maxLength={64} placeholder="เช่น ห้องแล็บ 1"
              onChange={(e) => setAdding({ ...adding, name: e.target.value })} className="mt-0.5 block rounded border border-slate-300 px-2 py-1 text-sm" />
          </label>
          <button type="submit" className={smallBtn}>เพิ่ม</button>
          <button type="button" className={smallBtn} onClick={() => { setAdding(null); setError(null); }}>ยกเลิก</button>
        </form>
      )}
      <section className="rounded-xl bg-white p-4 shadow">
        <p className="text-sm text-slate-700">ออนไลน์ {online}/{gateways.length}{pending > 0 ? ` · รอติดตั้ง ${pending} ตัว` : ''}</p>
        {gateways.length === 0 && <p className="mt-2 text-sm text-slate-600">ยังไม่มี gateway ส่งข้อมูลเข้ามา{canEdit ? ' — กด “เพิ่ม gateway” เพื่อเตรียมรหัสผ่านก่อนติดตั้ง' : ''}</p>}
        {gateways.length > 0 && (
          <table className="data-table table-stack mt-2">
            <thead>
              <tr>
                <th>ชื่อ</th><th>Topic</th><th>สถานะ</th><th>เห็นล่าสุด</th><th>ได้ยินเซนเซอร์</th><th>รหัสผ่าน MQTT</th>
                {showFirmware && <th>เฟิร์มแวร์</th>}
                {showIp && <th>IP</th>}
                {canEdit && <th><span className="sr-only">การจัดการ</span></th>}
              </tr>
            </thead>
            <tbody>
              {gateways.map((g) => (
                <tr key={g.id}>
                  <td className="break-all" data-label="ชื่อ">
                    {editing?.id === g.id ? (
                      <form onSubmit={saveName} className="flex flex-wrap items-center gap-1">
                        <input aria-label={`ชื่อ gateway ${g.topic}`} autoFocus value={editing.name} maxLength={64}
                          onChange={(e) => setEditing({ id: g.id, name: e.target.value })} className="rounded border border-slate-300 px-2 py-1 text-sm" />
                        <button type="submit" className={smallBtn}>บันทึก</button>
                        <button type="button" className={smallBtn} onClick={() => setEditing(null)}>ยกเลิก</button>
                      </form>
                    ) : (
                      canEdit
                        ? <Link to={`/admin/gateways/${g.id}`} data-gw-name className="font-medium text-sky-700 hover:underline">{gwLabel(g)}</Link>
                        : <span data-gw-name className="font-medium text-slate-900">{gwLabel(g)}</span>
                    )}
                  </td>
                  <td className={`break-all text-slate-600 ${gwLabel(g) === g.topic ? 'hide-mobile' : ''}`} data-label="Topic">{g.topic}</td>
                  <td data-label="สถานะ">
                    {isPending(g)
                      ? <StatusBadge tone="info">รอติดตั้ง</StatusBadge>
                      : <StatusBadge tone={g.online ? 'ok' : 'danger'}>{g.online ? 'ออนไลน์' : 'ออฟไลน์'}</StatusBadge>}
                  </td>
                  <td className="sm:whitespace-nowrap" data-label="เห็นล่าสุด">
                    {g.last_seen ? (
                      <span title={formatDateTime(g.last_seen)}>{`${formatDateTime(g.last_seen)} (${formatAgo(g.last_seen)})`}</span>
                    ) : (
                      'ยังไม่เคยส่งข้อมูล'
                    )}
                  </td>
                  <td className="sm:whitespace-nowrap" data-label="ได้ยินเซนเซอร์">{g.sensorsHeard ?? 0} ตัว</td>
                  <td className="sm:whitespace-nowrap" data-label="รหัสผ่าน MQTT">
                    {g.mqtt?.hasPassword
                      ? <StatusBadge tone="ok" title={g.mqtt.setAt ? `ตั้งเมื่อ ${formatDateTime(g.mqtt.setAt)}` : undefined}>ตั้งแล้ว</StatusBadge>
                      : <StatusBadge tone="warning">ยังไม่ตั้ง</StatusBadge>}
                  </td>
                  {showFirmware && <td data-label="เฟิร์มแวร์">{g.firmware ?? '—'}</td>}
                  {showIp && <td data-label="IP">{g.ip ?? '—'}</td>}
                  {canEdit && (
                    <td>
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        <button type="button" className={`${smallBtn} sm:w-36`} aria-label={`${g.mqtt?.hasPassword ? 'สร้างรหัสผ่านใหม่' : 'สร้างรหัสผ่าน MQTT'} ${g.topic}`} onClick={() => makePassword(g)}>
                          {g.mqtt?.hasPassword ? 'สร้างรหัสผ่านใหม่' : 'สร้างรหัสผ่าน MQTT'}
                        </button>
                        <button type="button" className={smallBtn} aria-label={`ตั้งชื่อ ${g.topic}`} onClick={() => setEditing({ id: g.id, name: gwLabel(g) })}>ตั้งชื่อ</button>
                        <RowMenu label={`เมนูเพิ่มเติม ${g.topic}`} items={[{ label: 'ลบ gateway', danger: true, onClick: () => setDeleting(g) }]} />
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {deleting && <DeleteDialog gateway={deleting} onClose={() => setDeleting(null)} onDone={() => { setDeleting(null); load(); }} />}
      {confirmDialog}
    </div>
  );
}
