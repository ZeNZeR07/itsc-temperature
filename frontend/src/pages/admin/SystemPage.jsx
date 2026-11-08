import { useCallback, useEffect, useState } from 'react';
import { useConfirm } from '../../components/ConfirmDialog.jsx';
import { toast } from '../../components/Toast.jsx';
import { useCanEdit } from '../../auth/useCanEdit.js';
import { useSocket } from '../../hooks/useSocket.js';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatAgo, formatDateTime, formatTime } from '../../lib/format.js';
import PageHeader from '../../components/PageHeader.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import Notice from '../../components/Notice.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';

const nf = new Intl.NumberFormat('en-US');
const mb = (b) => `${(b / 1024 / 1024).toFixed(1)} MB`;

function uptime(s) {
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d} วัน ${h} ชม. ${m} นาที` : `${h} ชม. ${m} นาที`;
}

function Card({ title, ok, children }) {
  return (
    <section data-testid="status-card" data-ok={String(ok)} className={`rounded-xl shadow p-4 bg-white border-l-4 ${ok ? 'border-green-500' : 'border-red-500'}`}>
      <h2 className="font-medium flex items-center gap-2">
        <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${ok ? 'bg-green-500' : 'bg-red-500'}`} />
        {title}
        <span className="sr-only">{ok ? '(ปกติ)' : '(ต้องตรวจสอบ)'}</span>
      </h2>
      <div className="text-sm text-slate-700 mt-1 space-y-0.5">{children}</div>
    </section>
  );
}

const smallBtn = 'rounded-md border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50 whitespace-nowrap';
const gwLabel = (g) => (g.name && g.name !== g.topic ? g.name : g.topic);

// Gateway table of the status card: name (admin can rename) and "เลิกใช้ gateway" for one that was replaced / switched off for good.
// Retired gateways are not counted in the status and listed below with "กลับมาใช้".
function GatewayCard({ gateways, retired, ok, gwOnline, canEdit, reload }) {
  const [confirm, confirmDialog] = useConfirm();
  const [editing, setEditing] = useState(null); // { id, name }
  const [error, setError] = useState(null);

  async function call(url, options, done) {
    setError(null);
    try {
      await apiFetch(url, options);
      toast(done);
      await reload();
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    }
  }

  async function retire(g) {
    const yes = await confirm({
      title: `เลิกใช้ gateway “${gwLabel(g)}”?`,
      message: 'Gateway จะถูกซ่อนจากสถานะระบบและระบบจะไม่แจ้งเตือน “gateway ออฟไลน์” ของตัวนี้อีก เหตุการณ์ที่ยังเปิดอยู่ของ gateway นี้จะถูกปิดอัตโนมัติ (ไม่ส่ง Telegram) ถ้า gateway นี้ส่งข้อมูลมาอีกครั้งจะกลับมาใช้งานเอง และกด “กลับมาใช้” ได้จากรายการด้านล่าง',
      confirmLabel: 'เลิกใช้ gateway',
    });
    if (yes) call(`/api/gateways/${g.id}/retire`, { method: 'POST', body: {} }, `เลิกใช้ gateway “${gwLabel(g)}” แล้ว`);
  }

  async function saveName(e) {
    e.preventDefault();
    const name = editing.name.trim();
    if (!name) return setError('กรุณากรอกชื่อ gateway');
    if (await call(`/api/gateways/${editing.id}`, { method: 'PATCH', body: { name } }, `ตั้งชื่อ gateway เป็น “${name}” แล้ว`)) setEditing(null);
  }

  return (
    <Card title="Gateway" ok={ok}>
      <p>ออนไลน์ {gwOnline}/{gateways.length}</p>
      {error && <Notice tone="error">{error}</Notice>}
      {gateways.length === 0 && <p>ยังไม่มี gateway ส่งข้อมูลเข้ามา</p>}
      {gateways.length > 0 && (
        <table className="data-table mt-1">
          <thead>
            <tr><th>ชื่อ / topic</th><th>สถานะ</th><th>เห็นล่าสุด</th>{canEdit && <th><span className="sr-only">การจัดการ</span></th>}</tr>
          </thead>
          <tbody>
            {gateways.map((g) => (
              <tr key={g.id}>
                <td className="break-all">
                  {editing?.id === g.id ? (
                    <form onSubmit={saveName} className="flex flex-wrap items-center gap-1">
                      <input aria-label={`ชื่อ gateway ${g.topic}`} autoFocus value={editing.name} maxLength={64}
                        onChange={(e) => setEditing({ id: g.id, name: e.target.value })} className="rounded border border-slate-300 px-2 py-1 text-sm" />
                      <button type="submit" className={smallBtn}>บันทึก</button>
                      <button type="button" className={smallBtn} onClick={() => setEditing(null)}>ยกเลิก</button>
                    </form>
                  ) : (
                    <>
                      {gwLabel(g)}
                      {gwLabel(g) !== g.topic && <span className="block text-xs text-slate-500">{g.topic}</span>}
                    </>
                  )}
                </td>
                <td><StatusBadge tone={g.online ? 'ok' : 'danger'}>{g.online ? 'ออนไลน์' : 'ออฟไลน์'}</StatusBadge></td>
                <td>
                  {g.last_seen ? (
                    <span title={formatDateTime(g.last_seen)}>{`${formatDateTime(g.last_seen)} (${formatAgo(g.last_seen)})`}</span>
                  ) : (
                    'ยังไม่เคยส่งข้อมูล'
                  )}
                </td>
                {canEdit && (
                  <td>
                    <div className="flex flex-wrap gap-1">
                      <button type="button" className={smallBtn} aria-label={`ตั้งชื่อ ${g.topic}`} onClick={() => setEditing({ id: g.id, name: gwLabel(g) })}>ตั้งชื่อ</button>
                      <button type="button" className={`${smallBtn} border-red-300 text-red-700`} aria-label={`เลิกใช้ gateway ${g.topic}`} onClick={() => retire(g)}>เลิกใช้ gateway</button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {retired.length > 0 && (
        <div className="mt-3 border-t pt-2" data-testid="retired-gateways">
          <h3 className="font-medium text-slate-800">gateway ที่เลิกใช้แล้ว</h3>
          <p className="text-xs text-slate-500">ไม่นับในสถานะระบบ — ถ้าส่งข้อมูลมาอีกจะกลับมาใช้งานเอง</p>
          <ul className="divide-y">
            {retired.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="break-all">
                  {gwLabel(g)}
                  <span className="block text-xs text-slate-500">{g.last_seen ? `เห็นล่าสุด ${formatDateTime(g.last_seen)}` : 'ยังไม่เคยส่งข้อมูล'} · เลิกใช้เมื่อ {formatDateTime(g.retired_at)}</span>
                </span>
                {canEdit && (
                  <button type="button" className={smallBtn} aria-label={`กลับมาใช้ ${g.topic}`}
                    onClick={() => call(`/api/gateways/${g.id}/restore`, { method: 'POST', body: {} }, `นำ gateway “${gwLabel(g)}” กลับมาใช้แล้ว`)}>กลับมาใช้</button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {confirmDialog}
    </Card>
  );
}

export default function SystemPage() {
  const [s, setS] = useState(null);
  const [error, setError] = useState(null);
  const [loadedAt, setLoadedAt] = useState(null);
  const [busy, setBusy] = useState(false);
  const canEdit = useCanEdit();

  const load = useCallback(() => {
    setBusy(true);
    return apiFetch('/api/system/status')
      .then((d) => {
        setS(d);
        setError(null);
        setLoadedAt(Date.now());
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setBusy(false));
  }, []);
  // a retired gateway that sends data again returns to the list at once
  useSocket('gateway:revived', load);
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  const header = (
    <PageHeader
      title="สถานะระบบ"
      description="สุขภาพของส่วนต่าง ๆ ของระบบ รีเฟรชเองทุก 30 วินาที"
      actions={
        <button type="button" onClick={load} disabled={busy} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-50">
          รีเฟรช
        </button>
      }
    />
  );

  if (!s) {
    return (
      <div className="space-y-4">
        {header}
        {error ? <Notice tone="error" onRetry={load}>{error}</Notice> : <LoadingState />}
      </div>
    );
  }

  const gwOnline = s.gateways.filter((g) => g.online).length;
  const parts = [
    { title: 'MQTT', ok: s.mqtt.connected },
    { title: 'Gateway', ok: s.gateways.length > 0 && gwOnline === s.gateways.length },
    { title: 'ฐานข้อมูล', ok: true },
    { title: 'การเขียนข้อมูล', ok: s.storage.pendingWrites < 1000 },
    { title: 'Telegram', ok: s.notifier.tokenConfigured && s.notifier.chatConfigured },
    { title: 'Backup และ snapshot', ok: !!s.backup.lastAt },
  ];
  const ok = Object.fromEntries(parts.map((p) => [p.title, p.ok]));
  const bad = parts.filter((p) => !p.ok);

  return (
    <div className="space-y-4">
      {header}
      {error && <Notice tone="error" onRetry={load}>{`รีเฟรชไม่สำเร็จ แสดงข้อมูลเมื่อ ${formatTime(loadedAt)} — ${error}`}</Notice>}
      <div
        data-testid="system-summary"
        className={`rounded-lg border-l-4 px-4 py-3 ${bad.length ? 'border-red-600 bg-red-50 text-red-900' : 'border-green-600 bg-green-50 text-green-900'}`}
      >
        <p className="font-semibold">
          {bad.length ? `ต้องตรวจสอบ ${bad.length} ส่วน: ${bad.map((p) => p.title).join(', ')}` : 'ทุกส่วนทำงานปกติ'}
        </p>
        <p className="text-sm">
          เปิดมาแล้ว {uptime(s.uptimeS)} · เวอร์ชัน {s.version} · อัปเดตล่าสุด {formatTime(loadedAt)}
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        <Card title="MQTT" ok={ok.MQTT}>
          <p>{s.mqtt.connected ? 'เชื่อมต่อแล้ว' : 'ขาดการเชื่อมต่อ'}</p>
          <p>รับแล้ว {nf.format(s.mqtt.received)} · ถูกปฏิเสธ {nf.format(s.mqtt.rejected)} · รูปแบบผิด {nf.format(s.mqtt.invalid)}</p>
          <p>ข้อความล่าสุด: {s.mqtt.lastMessageAt ? `${formatDateTime(s.mqtt.lastMessageAt)} (${formatAgo(s.mqtt.lastMessageAt)})` : 'ไม่มีข้อมูล'}</p>
        </Card>
        <GatewayCard gateways={s.gateways} retired={s.retiredGateways ?? []} ok={ok.Gateway} gwOnline={gwOnline} canEdit={canEdit} reload={load} />
        <Card title="ฐานข้อมูล" ok={ok['ฐานข้อมูล']}>
          <p>ขนาดไฟล์ {mb(s.db.sizeBytes)}</p>
          <p>แถวข้อมูลดิบ 24 ชั่วโมงล่าสุด: {nf.format(s.db.rawRows)}</p>
          <p>แถวข้อมูลรายนาที: {nf.format(s.db.m1Rows)}</p>
        </Card>
        <Card title="การเขียนข้อมูล" ok={ok['การเขียนข้อมูล']}>
          <p>รอเขียน {nf.format(s.storage.pendingWrites)} แถว</p>
          {!ok['การเขียนข้อมูล'] && <p className="text-red-700">คิวเขียนข้อมูลค้างมาก ตรวจสอบพื้นที่ดิสก์ของเซิร์ฟเวอร์</p>}
        </Card>
        <Card title="Telegram" ok={ok.Telegram}>
          <p>{s.notifier.tokenConfigured ? 'ตั้งค่า token แล้ว' : 'ยังไม่ได้ตั้งค่า token'}</p>
          <p>{s.notifier.chatConfigured ? 'ตั้งค่า Chat ID แล้ว' : 'ยังไม่ได้ตั้งค่า Chat ID'}</p>
          <p>ข้อความค้างในคิว {s.notifier.pending}</p>
        </Card>
        <Card title="Backup และ snapshot" ok={ok['Backup และ snapshot']}>
          <p>Backup ล่าสุด: {s.backup.lastAt ? formatDateTime(s.backup.lastAt) : 'ยังไม่มี'}</p>
          <p>ไฟล์ snapshot: {nf.format(s.snapshots.count)}</p>
        </Card>
      </div>
    </div>
  );
}
