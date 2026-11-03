import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatDateTime } from '../../lib/format.js';

const nf = new Intl.NumberFormat('en-US');
const mb = (b) => `${(b / 1024 / 1024).toFixed(1)} MB`;

function uptime(s) {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h} ชม. ${m} นาที`;
}

function Card({ title, ok, children }) {
  return (
    <section data-testid="status-card" data-ok={String(ok)} className={`rounded-xl shadow p-4 bg-white border-l-4 ${ok ? 'border-green-500' : 'border-red-500'}`}>
      <h2 className="font-medium flex items-center gap-2">
        <span className={`inline-block h-2.5 w-2.5 rounded-full ${ok ? 'bg-green-500' : 'bg-red-500'}`} />
        {title}
      </h2>
      <div className="text-sm text-slate-700 mt-1 space-y-0.5">{children}</div>
    </section>
  );
}

export default function SystemPage() {
  const [s, setS] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(
    () => apiFetch('/api/system/status').then(setS).catch((e) => setError(errorMessage(e))),
    [],
  );
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  if (!s) return error ? <p role="alert" className="text-red-600">{error}</p> : <p className="text-slate-500">กำลังโหลด...</p>;

  const gwOnline = s.gateways.filter((g) => g.online).length;
  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">สถานะระบบ</h1>
      <p className="text-sm text-slate-500">เปิดมาแล้ว {uptime(s.uptimeS)} · เวอร์ชัน {s.version}</p>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        <Card title="MQTT" ok={s.mqtt.connected}>
          <p>{s.mqtt.connected ? 'เชื่อมต่อแล้ว' : 'ขาดการเชื่อมต่อ'}</p>
          <p>รับแล้ว {nf.format(s.mqtt.received)} · ถูกปฏิเสธ {nf.format(s.mqtt.rejected)} · รูปแบบผิด {nf.format(s.mqtt.invalid)}</p>
          <p>ข้อความล่าสุด: {s.mqtt.lastMessageAt ? formatDateTime(s.mqtt.lastMessageAt) : 'ไม่มีข้อมูล'}</p>
        </Card>
        <Card title="Gateway" ok={s.gateways.length > 0 && gwOnline === s.gateways.length}>
          <p>ออนไลน์ {gwOnline}/{s.gateways.length}</p>
          {s.gateways.map((g) => (
            <p key={g.id}>{g.topic}: {g.online ? 'ออนไลน์' : 'ออฟไลน์'}</p>
          ))}
        </Card>
        <Card title="ฐานข้อมูล" ok>
          <p>ขนาดไฟล์ {mb(s.db.sizeBytes)}</p>
          <p>แถวข้อมูลดิบ 24 ชั่วโมงล่าสุด: {nf.format(s.db.rawRows)}</p>
          <p>แถวข้อมูลรายนาที: {nf.format(s.db.m1Rows)}</p>
        </Card>
        <Card title="การเขียนข้อมูล" ok={s.storage.pendingWrites < 1000}>
          <p>รอเขียน {nf.format(s.storage.pendingWrites)} แถว</p>
        </Card>
        <Card title="Telegram" ok={s.notifier.tokenConfigured && s.notifier.chatConfigured}>
          <p>{s.notifier.tokenConfigured ? 'ตั้งค่า token แล้ว' : 'ยังไม่ได้ตั้งค่า token'}</p>
          <p>{s.notifier.chatConfigured ? 'ตั้งค่า Chat ID แล้ว' : 'ยังไม่ได้ตั้งค่า Chat ID'}</p>
          <p>ข้อความค้างในคิว {s.notifier.pending}</p>
        </Card>
        <Card title="Backup และ snapshot" ok={!!s.backup.lastAt}>
          <p>Backup ล่าสุด: {s.backup.lastAt ? formatDateTime(s.backup.lastAt) : 'ยังไม่มี'}</p>
          <p>ไฟล์ snapshot: {nf.format(s.snapshots.count)}</p>
        </Card>
      </div>
    </div>
  );
}
