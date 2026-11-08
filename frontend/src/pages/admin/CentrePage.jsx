import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiFetch } from '../../api.js';
import { summarizeHours } from '../../lib/hours.js';
import { formatDateTime } from '../../lib/format.js';
import PageHeader from '../../components/PageHeader.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import Notice from '../../components/Notice.jsx';
import CentreForm from './centre/CentreForm.jsx';
import HoursEditor from './centre/HoursEditor.jsx';
import AcSection from './centre/AcSection.jsx';
import { useCanEdit } from '../../auth/useCanEdit.js';
import ArchiveCentre from './centre/ArchiveCentre.jsx';
import { CentreSensors, IgnoredSensors, NewSensors, useCentreSensors } from './centre/SensorSections.jsx';

function Section({ id, title, description, tone, children }) {
  return (
    <section
      aria-labelledby={`${id}-title`}
      id={id}
      className={`rounded-xl shadow p-4 space-y-3 ${tone === 'attention' ? 'bg-amber-50 border border-amber-200' : 'bg-white'}`}
    >
      <div>
        <h2 id={`${id}-title`} className="font-medium text-slate-900">{title}</h2>
        {description && <p className="text-sm text-slate-500">{description}</p>}
      </div>
      {children}
    </section>
  );
}

// /admin/rooms/:id - everything about one centre: info and weekly hours, AC units and sensors.
export default function CentrePage() {
  const roomId = Number(useParams().id);
  const [room, setRoom] = useState(null);
  const [error, setError] = useState(null);
  const sensors = useCentreSensors(roomId);
  const canEdit = useCanEdit();

  const load = useCallback(
    () =>
      apiFetch(`/api/rooms/${roomId}`)
        .then((d) => {
          setRoom(d.room);
          setError(null);
        })
        .catch((err) => setError(err?.status === 404 ? 'not_found' : 'โหลดข้อมูลศูนย์ไม่สำเร็จ')),
    [roomId],
  );
  useEffect(() => {
    load();
  }, [load]);

  const back = <Link to="/admin/rooms" className="text-sm text-sky-700 hover:underline">← ศูนย์ทั้งหมด</Link>;

  if (error === 'not_found') {
    return (
      <div className="space-y-4">
        {back}
        <Notice tone="error">ไม่พบศูนย์นี้ อาจถูกลบหรือพิมพ์ที่อยู่ผิด</Notice>
      </div>
    );
  }
  if (!room) {
    return (
      <div className="space-y-4">
        {back}
        {error ? <Notice tone="error" onRetry={load}>{error}</Notice> : <LoadingState />}
      </div>
    );
  }

  const unassigned = sensors.unassigned ?? [];

  // A deleted (archived) centre stays reachable by URL for its history, but is read-only here; restore it from the list.
  if (room.archived_at != null) {
    return (
      <div className="space-y-4">
        {back}
        <PageHeader title={`${room.name} (ลบแล้ว)`} description={`${room.width_m} × ${room.depth_m} × ${room.height_m} ม.`} />
        <Notice tone="warning">
          {`ศูนย์นี้ถูกลบแล้ว (ลบเมื่อ ${formatDateTime(room.archived_at)}) ข้อมูลย้อนหลังยังดูได้ — ${canEdit ? 'กู้คืนได้ที่ “ศูนย์ที่ลบแล้ว” ในหน้าศูนย์ทั้งหมด' : 'ติดต่อผู้ดูแลระบบถ้าต้องการกู้คืน'}`}
        </Notice>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {back}
      <PageHeader
        title={room.name}
        description={`${room.site ? `${room.site} · ` : ''}${room.width_m} × ${room.depth_m} × ${room.height_m} ม. · ${summarizeHours(room.hours)}`}
        actions={<Link to={`/floorplan?roomId=${room.id}`} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">{canEdit ? 'แก้ไขผัง' : 'ดูผัง'}</Link>}
      />
      {sensors.error && <Notice tone="error" onRetry={sensors.reload}>{sensors.error}</Notice>}
      {canEdit && unassigned.length > 0 && (
        <Notice tone="warning">
          {`มีเซนเซอร์ใหม่ ${unassigned.length} ตัวที่ยังไม่ผูกกับศูนย์ใด `}
          <a href="#new-sensors" className="font-medium underline">ดูและเพิ่มเข้าศูนย์นี้</a>
        </Notice>
      )}

      <Section id="centre-info" title="ข้อมูลศูนย์" description="ชื่อ สถานที่ ขนาดห้อง และเวลาเปิด-ปิดของแต่ละวัน">
        <CentreForm key={`info-${room.id}`} initial={room} onSaved={(r) => (r?.id ? setRoom(r) : load())} />
        <div className="border-t border-slate-100 pt-3">
          <h3 className="text-sm font-medium text-slate-700 mb-2">เวลาเปิด-ปิดแต่ละวัน</h3>
          <HoursEditor key={`hours-${room.id}`} room={room} onSaved={(r) => r?.id && setRoom(r)} />
        </div>
      </Section>

      <Section id="centre-ac" title="แอร์" description="แอร์แต่ละตัวและตำแหน่งบนผัง (เมตร จากมุมซ้ายบน)">
        <AcSection key={room.id} room={room} />
      </Section>

      <Section id="centre-sensors" title="เซนเซอร์ของศูนย์" description={canEdit ? 'ตั้งชื่อ เปิด/ปิดใช้งาน วางบนผัง และ Calibration' : 'ดูสถานะเซนเซอร์ของศูนย์นี้'}>
        <CentreSensors room={room} sensors={sensors.mine} latest={sensors.latest} onChanged={sensors.reload} />
      </Section>

      <Section
        id="new-sensors"
        title="เซนเซอร์ใหม่ที่ยังไม่ผูก"
        description="เซนเซอร์ที่ gateway พบแต่ยังไม่ได้อยู่ในศูนย์ใด"
        tone={unassigned.length ? 'attention' : undefined}
      >
        <NewSensors room={room} sensors={sensors.unassigned} latest={sensors.latest} onChanged={sensors.reload} />
      </Section>

      <Section
        id="ignored-sensors"
        title="เซนเซอร์ที่ไม่ใช้"
        description={`เซนเซอร์ที่ปิดใช้งานไว้และไม่อยู่ในศูนย์ใด (เช่น ของห้องอื่นที่ gateway รับสัญญาณได้)${canEdit ? ' เพิ่มเข้าศูนย์นี้ได้' : ''}`}
      >
        <IgnoredSensors room={room} sensors={sensors.ignored} latest={sensors.latest} onChanged={sensors.reload} />
      </Section>

      {canEdit && (
        <section aria-labelledby="centre-danger-title" id="centre-danger" className="rounded-xl border border-red-200 bg-red-50/40 p-4 space-y-3">
          <h2 id="centre-danger-title" className="font-medium text-red-800">ลบศูนย์</h2>
          <ArchiveCentre room={room} />
        </section>
      )}
    </div>
  );
}
