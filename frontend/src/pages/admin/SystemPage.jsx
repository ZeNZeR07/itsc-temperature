import { useCallback, useEffect, useState } from 'react';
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

export default function SystemPage() {
  const [s, setS] = useState(null);
  const [error, setError] = useState(null);
  const [loadedAt, setLoadedAt] = useState(null);
  const [busy, setBusy] = useState(false);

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
        <Card title="Gateway" ok={ok.Gateway}>
          <p>ออนไลน์ {gwOnline}/{s.gateways.length}</p>
          {s.gateways.length === 0 && <p>ยังไม่มี gateway ส่งข้อมูลเข้ามา</p>}
          {s.gateways.length > 0 && (
            <table className="data-table mt-1">
              <thead>
                <tr><th>Topic</th><th>สถานะ</th><th>เห็นล่าสุด</th></tr>
              </thead>
              <tbody>
                {s.gateways.map((g) => (
                  <tr key={g.id}>
                    <td className="break-all">{g.topic}</td>
                    <td><StatusBadge tone={g.online ? 'ok' : 'danger'}>{g.online ? 'ออนไลน์' : 'ออฟไลน์'}</StatusBadge></td>
                    <td>
                      {g.last_seen ? (
                        <span title={formatDateTime(g.last_seen)}>{`${formatDateTime(g.last_seen)} (${formatAgo(g.last_seen)})`}</span>
                      ) : (
                        'ยังไม่เคยส่งข้อมูล'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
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
