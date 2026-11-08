import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from '../../components/Toast.jsx';
import { useCanEdit } from '../../auth/useCanEdit.js';
import { NARROW_QUERY, useMediaQuery } from '../../hooks/useMediaQuery.js';
import { useSystemStatus } from '../../hooks/useSystemStatus.js';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatAgo, formatDateTime, formatTime } from '../../lib/format.js';
import { gatewayPath, gwLabel, isPending, shortAgo, sortGateways } from '../../lib/gateways.js';
import PageHeader from '../../components/PageHeader.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import Notice from '../../components/Notice.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import { btnRow, btnSecondary } from '../../components/buttons.js';

const nf = new Intl.NumberFormat('en-US');
const mb = (b) => `${(b / 1024 / 1024).toFixed(1)} MB`;
const PHONE_GATEWAYS = 5;

function uptime(s) {
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d} วัน ${h} ชม. ${m} นาที` : `${h} ชม. ${m} นาที`;
}

const LEVEL = {
  ok: { border: 'border-green-500', dot: 'bg-green-500', sr: '(ปกติ)' },
  warning: { border: 'border-amber-400', dot: 'bg-amber-400', sr: '(ควรจับตา)' },
  error: { border: 'border-red-500', dot: 'bg-red-500', sr: '(ต้องตรวจสอบ)' },
};

// level: ok (green) · warning (yellow, not counted as a problem in the banner) · error (red).
function Card({ id, title, level, highlight, headerLink, children }) {
  const l = LEVEL[level];
  return (
    <section
      id={`card-${id}`}
      data-testid="status-card"
      data-ok={String(level !== 'error')}
      data-level={level}
      data-highlight={String(Boolean(highlight))}
      className={`flex h-full flex-col rounded-xl bg-white p-4 shadow border-l-4 transition-shadow ${l.border} ${highlight ? 'ring-2 ring-sky-400 shadow-lg' : ''}`}
    >
      <h2 className="flex items-center gap-2 font-medium">
        <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${l.dot}`} />
        {title}
        <span className="sr-only">{l.sr}</span>
        {headerLink && <span className="ml-auto text-sm font-normal">{headerLink}</span>}
      </h2>
      <div className="mt-1 min-h-0 flex-1 space-y-0.5 text-sm text-slate-700">{children}</div>
    </section>
  );
}

const TELEGRAM_REASONS = {
  network_error: 'เชื่อมต่อ Telegram ไม่ได้',
  rate_limited: 'ถูกจำกัดความถี่ (ระบบลองส่งใหม่เอง)',
};
function telegramReason(reason) {
  const m = /^http_(\d{3})$/.exec(reason ?? '');
  if (m) return Number(m[1]) >= 500 ? `เซิร์ฟเวอร์ Telegram ขัดข้อง (${m[1]})` : `Telegram ปฏิเสธคำขอ (${m[1]})`;
  return TELEGRAM_REASONS[reason] ?? reason ?? 'ไม่ทราบสาเหตุ';
}

// The list scrolls inside the card on desktop; a fade at the bottom shows there is more below.
function GatewayList({ shown, canEdit }) {
  const ref = useRef(null);
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const check = () => setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
    check();
    el.addEventListener('scroll', check);
    window.addEventListener('resize', check);
    return () => { el.removeEventListener('scroll', check); window.removeEventListener('resize', check); };
  }, [shown]);
  return (
    <div className="relative">
      <ul ref={ref} className="divide-y divide-slate-100 lg:max-h-44 lg:overflow-y-auto">
        {shown.map((g) => (
          <li key={g.id} className="flex items-start gap-2 py-1.5">
            <span aria-hidden="true" className={`mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full ${g.online ? 'bg-green-500' : isPending(g) ? 'bg-slate-400' : 'bg-red-500'}`} />
            <span className="sr-only">{g.online ? 'ออนไลน์' : isPending(g) ? 'รอติดตั้ง' : 'ออฟไลน์'}</span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                {canEdit
                  ? <Link to={gatewayPath(g.id, true)} className="break-all font-medium text-sky-700 hover:underline">{gwLabel(g)}</Link>
                  : <span className="break-all font-medium text-slate-900">{gwLabel(g)}</span>}
                {!g.mqtt?.hasPassword && <StatusBadge tone="warning">ยังไม่ตั้งรหัส</StatusBadge>}
              </span>
              {gwLabel(g) !== g.topic && <span className="block break-all text-xs text-slate-500">{g.topic}</span>}
            </span>
            <span className="shrink-0 text-right text-xs text-slate-600">
              <span className="block">{g.last_seen ? shortAgo(g.last_seen) : 'รอติดตั้ง'}</span>
              <span className="block">ได้ยินเซนเซอร์ {g.sensorsHeard ?? 0} ตัว</span>
            </span>
          </li>
        ))}
      </ul>
      {more && <div aria-hidden="true" data-testid="gateway-more" className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-white to-transparent" />}
    </div>
  );
}

function GatewayCard({ s, level, highlight, narrow, canEdit }) {
  const all = sortGateways(s.gateways ?? []);
  const online = all.filter((g) => g.online).length;
  const pending = all.filter(isPending).length;
  const shown = narrow ? all.slice(0, PHONE_GATEWAYS) : all;
  return (
    <Card id="gateway" title="Gateway" level={level} highlight={highlight}
      headerLink={<Link to="/admin/gateways" className="text-sky-700 hover:underline">จัดการ gateway →</Link>}>
      <p>ออนไลน์ {online}/{all.length}{pending > 0 ? ` · รอติดตั้ง ${pending} ตัว` : ''}</p>
      {all.length === 0 && <p>ยังไม่มี gateway ส่งข้อมูลเข้ามา</p>}
      {all.length > 0 && <GatewayList shown={shown} canEdit={canEdit} />}
      {narrow && all.length > PHONE_GATEWAYS && (
        <p><Link to="/admin/gateways" className="text-sky-700 hover:underline">ดูทั้งหมด ({all.length})</Link></p>
      )}
    </Card>
  );
}

function BackupCard({ s, level, highlight, canEdit, reload }) {
  const b = s.backup;
  const [starting, setStarting] = useState(false);
  const running = starting || Boolean(b.running);
  async function backupNow() {
    setStarting(true);
    try {
      await apiFetch('/api/system/backup', { method: 'POST', body: {} });
      toast('Backup เสร็จแล้ว');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setStarting(false);
    }
    await reload();
  }
  return (
    <Card id="backup" title="Backup และ snapshot" level={level} highlight={highlight}>
      <p>Backup ล่าสุด: {b.lastAt ? `${formatDateTime(b.lastAt)} (${formatAgo(b.lastAt)})` : 'ยังไม่มี'}</p>
      {b.count > 0 && <p>เก็บไว้ {nf.format(b.count)} ไฟล์</p>}
      {b.error && <p className="text-red-700">Backup ล้มเหลวล่าสุด: {formatDateTime(b.error.at)} — {b.error.message}</p>}
      {!b.error && level === 'warning' && b.lastAt && <p className="text-amber-800">เก่ากว่าปกติ (ปกติ Backup ทุกคืนเวลา 02:30)</p>}
      {!b.error && level === 'error' && <p className="text-red-700">ไม่มี Backup ใหม่เกิน 2 วัน</p>}
      <p>ไฟล์ snapshot: {nf.format(s.snapshots?.count ?? 0)}</p>
      {canEdit && (
        <p className="pt-1">
          <button type="button" disabled={running} onClick={backupNow}
            className={btnRow}>
            {running ? 'กำลัง Backup…' : 'Backup ตอนนี้'}
          </button>
        </p>
      )}
    </Card>
  );
}

export default function SystemPage() {
  const { s, error, loadedAt, busy, load } = useSystemStatus();
  const canEdit = useCanEdit();
  const narrow = useMediaQuery(NARROW_QUERY);
  const [highlight, setHighlight] = useState(null);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  function goTo(e, id) {
    e.preventDefault();
    document.getElementById(`card-${id}`)?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    setHighlight(id);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHighlight(null), 2000);
  }

  const header = (
    <PageHeader
      title="สถานะระบบ"
      description="สุขภาพของส่วนต่าง ๆ ของระบบ รีเฟรชเองทุก 30 วินาที"
      actions={
        <button type="button" onClick={load} disabled={busy} className={btnSecondary}>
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

  const gateways = s.gateways ?? [];
  const gwOnline = gateways.filter((g) => g.online).length;
  // a gateway the admin added that has never sent data is waiting to be installed: worth watching, not a fault
  const gwDown = gateways.filter((g) => !g.online && !isPending(g)).length;
  let gatewayLevel = 'ok';
  if (gateways.length === 0 || gwOnline === 0 || gwDown > 0) gatewayLevel = 'error';
  else if (gwOnline < gateways.length) gatewayLevel = 'warning';
  const tg = s.notifier;
  const backupLevel = s.backup.level ?? (s.backup.lastAt ? 'ok' : 'warning');
  let telegramLevel = 'ok';
  if (!(tg.tokenConfigured && tg.chatConfigured)) telegramLevel = 'error';
  else if (tg.lastError) telegramLevel = 'warning';
  // fixed grid order (3 columns × 2 rows); a card never moves because of its state
  const parts = [
    { id: 'mqtt', title: 'MQTT', level: s.mqtt.connected ? 'ok' : 'error' },
    { id: 'gateway', title: 'Gateway', level: gatewayLevel },
    { id: 'db', title: 'ฐานข้อมูล', level: 'ok' },
    { id: 'write', title: 'การเขียนข้อมูล', level: s.storage.pendingWrites < 1000 ? 'ok' : 'error' },
    { id: 'telegram', title: 'Telegram', level: telegramLevel },
    { id: 'backup', title: 'Backup และ snapshot', level: backupLevel },
  ];
  const level = Object.fromEntries(parts.map((p) => [p.id, p.level]));
  const bad = parts.filter((p) => p.level === 'error');
  const watch = parts.filter((p) => p.level === 'warning');
  const links = (list) => list.map((p, i) => (
    <span key={p.id}>
      {i > 0 && ', '}
      <a href={`#card-${p.id}`} onClick={(e) => goTo(e, p.id)} className="underline underline-offset-2 hover:no-underline">{p.title}</a>
    </span>
  ));
  const tone = bad.length ? 'border-red-600 bg-red-50 text-red-900' : watch.length ? 'border-amber-500 bg-amber-50 text-amber-900' : 'border-green-600 bg-green-50 text-green-900';

  return (
    <div className="space-y-4">
      {header}
      {error && <Notice tone="error" onRetry={load}>{`รีเฟรชไม่สำเร็จ แสดงข้อมูลเมื่อ ${formatTime(loadedAt)} — ${error}`}</Notice>}
      <div data-testid="system-summary" className={`rounded-lg border-l-4 px-4 py-3 ${tone}`}>
        <p className="font-semibold">
          {bad.length > 0 && <>ต้องตรวจสอบ {bad.length} ส่วน: {links(bad)}</>}
          {bad.length === 0 && watch.length > 0 && <>ทุกส่วนทำงานอยู่ — มี {watch.length} ส่วนที่ควรจับตา: {links(watch)}</>}
          {bad.length === 0 && watch.length === 0 && 'ทุกส่วนทำงานปกติ'}
        </p>
        {bad.length > 0 && watch.length > 0 && <p className="text-sm">ควรจับตา: {links(watch)}</p>}
        <p className="text-sm">
          เปิดมาแล้ว {uptime(s.uptimeS)} · เวอร์ชัน {s.version} · อัปเดตล่าสุด {formatTime(loadedAt)}
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3 lg:auto-rows-fr">
        <Card id="mqtt" title="MQTT" level={level.mqtt} highlight={highlight === 'mqtt'}>
          <p>{s.mqtt.connected ? 'เชื่อมต่อแล้ว' : 'ขาดการเชื่อมต่อ'}</p>
          <p className="text-xs text-slate-500">ตั้งแต่เปิดระบบ{s.startedAt ? ` (${formatDateTime(s.startedAt)})` : ''}</p>
          <p>รับแล้ว {nf.format(s.mqtt.received)} · ถูกปฏิเสธ {nf.format(s.mqtt.rejected)} · รูปแบบผิด {nf.format(s.mqtt.invalid)}</p>
          <p>ข้อความล่าสุด: {s.mqtt.lastMessageAt ? `${formatDateTime(s.mqtt.lastMessageAt)} (${formatAgo(s.mqtt.lastMessageAt)})` : 'ไม่มีข้อมูล'}</p>
        </Card>
        <GatewayCard s={s} level={level.gateway} highlight={highlight === 'gateway'} narrow={narrow} canEdit={canEdit} />
        <Card id="db" title="ฐานข้อมูล" level={level.db} highlight={highlight === 'db'}>
          <p>ขนาดไฟล์ {mb(s.db.sizeBytes)}</p>
          <p>แถวข้อมูลดิบ 24 ชั่วโมงล่าสุด: {nf.format(s.db.rawRows)}</p>
          <p>แถวข้อมูลรายนาที: {nf.format(s.db.m1Rows)}</p>
        </Card>
        <Card id="write" title="การเขียนข้อมูล" level={level.write} highlight={highlight === 'write'}>
          <p>รอเขียน {nf.format(s.storage.pendingWrites)} แถว</p>
          {level.write === 'error' && <p className="text-red-700">คิวเขียนข้อมูลค้างมาก ตรวจสอบพื้นที่ดิสก์ของเซิร์ฟเวอร์</p>}
        </Card>
        <Card id="telegram" title="Telegram" level={level.telegram} highlight={highlight === 'telegram'}>
          <p>{tg.tokenConfigured ? 'ตั้งค่า token แล้ว' : 'ยังไม่ได้ตั้งค่า token'}</p>
          <p>{tg.chatConfigured ? 'ตั้งค่า Chat ID แล้ว' : 'ยังไม่ได้ตั้งค่า Chat ID'}</p>
          <p>ข้อความค้างในคิว {tg.pending}</p>
          <p>ส่งสำเร็จล่าสุด: {tg.lastSentAt ? `${formatDateTime(tg.lastSentAt)} (${formatAgo(tg.lastSentAt)})` : 'ยังไม่เคยส่ง'}</p>
          {tg.lastError && <p className="text-amber-800">ผิดพลาดล่าสุด: {formatDateTime(tg.lastError.at)} — {telegramReason(tg.lastError.reason)}</p>}
        </Card>
        <BackupCard s={s} level={level.backup} highlight={highlight === 'backup'} canEdit={canEdit} reload={load} />
      </div>
    </div>
  );
}
