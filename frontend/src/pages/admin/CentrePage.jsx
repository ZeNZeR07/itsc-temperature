import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiFetch } from '../../api.js';
import { summarizeHours } from '../../lib/hours.js';
import PageHeader from '../../components/PageHeader.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import Notice from '../../components/Notice.jsx';
import { btnSecondary } from '../../components/buttons.js';
import CentreForm from './centre/CentreForm.jsx';
import HoursEditor from './centre/HoursEditor.jsx';
import AcSection from './centre/AcSection.jsx';
import { useCanEdit } from '../../auth/useCanEdit.js';
import ArchiveCentre from './centre/ArchiveCentre.jsx';
import ArchivedCentre from './centre/ArchivedCentre.jsx';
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
  const [justAdded, setJustAdded] = useState(null); // { id, name } of the sensor just added to this centre (its next-step box)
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
  const noNew = sensors.unassigned !== null && unassigned.length === 0 && !justAdded;
  const noIgnored = sensors.ignored !== null && sensors.ignored.length === 0;

  // A deleted (archived) centre stays reachable by URL for its history, but is read-only here (it cannot be restored).
  if (room.archived_at != null) {
    return (
      <div className="space-y-4">
        {back}
        <PageHeader title={`${room.name} (ลบแล้ว)`} description={`${room.width_m} × ${room.depth_m} × ${room.height_m} ม.`} />
        <ArchivedCentre room={room} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {back}
      <PageHeader
        title={room.name}
        description={`${room.site ? `${room.site} · ` : ''}${room.width_m} × ${room.depth_m} × ${room.height_m} ม. · ${summarizeHours(room.hours)}`}
        actions={<Link to={`/floorplan?roomId=${room.id}`} className={btnSecondary}>{canEdit ? 'แก้ไขผัง' : 'ดูผัง'}</Link>}
      />
      {sensors.error && <Notice tone="error" onRetry={sensors.reload}>{sensors.error}</Notice>}
      {canEdit && unassigned.length > 0 && (
        <Notice tone="warning">
          {`มีเซนเซอร์ใหม่ ${unassigned.length} ตัวที่ยังไม่ผูกกับศูนย์ใด `}
          <a href="#new-sensors" className="font-medium underline">ดูและเพิ่มเข้าศูนย์นี้</a>
        </Notice>
      )}

      {/* one save button per section: the info and the weekly hours are saved separately (two API calls), so they are two cards */}
      <Section id="centre-info" title="ข้อมูลศูนย์" description="ชื่อ สถานที่ และขนาดห้อง">
        <CentreForm key={`info-${room.id}`} initial={room} onSaved={(r) => (r?.id ? setRoom(r) : load())} />
      </Section>

      <Section id="centre-hours" title="เวลาเปิด-ปิด" description={canEdit ? 'ใช้กับกฎแจ้งเตือนที่ตรวจเฉพาะช่วงเปิดทำการ' : undefined}>
        <HoursEditor key={`hours-${room.id}`} room={room} onSaved={(r) => r?.id && setRoom(r)} />
      </Section>

      <Section id="centre-ac" title="แอร์" description="แอร์แต่ละตัวและตำแหน่งบนผัง (เมตร จากมุมซ้ายบน)">
        <AcSection key={room.id} room={room} />
      </Section>

      <Section id="centre-sensors" title="เซนเซอร์ของศูนย์" description={canEdit ? 'คลิกชื่อเพื่อเปิดรายละเอียด (แก้ชื่อ ลบเซนเซอร์) · ปิดใช้ชั่วคราว = พักเซนเซอร์แต่ยังอยู่บนผัง · ย้ายออกจากศูนย์ = กลับไปเป็นเซนเซอร์ใหม่' : 'ดูสถานะเซนเซอร์ของศูนย์นี้'}>
        <CentreSensors room={room} sensors={sensors.mine} latest={sensors.latest} onChanged={sensors.reload} />
      </Section>

      {/* nothing new and nothing switched off: one line instead of two empty boxes */}
      {noNew && noIgnored && (
        <p id="new-sensors" className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm text-slate-500">{canEdit ? 'ยังไม่มีเซนเซอร์ใหม่หรือที่ปิดใช้ — เมื่อเปิดเซนเซอร์ตัวใหม่ใกล้ gateway ระบบจะแสดง MAC ที่นี่ภายในไม่กี่นาที' : 'ยังไม่มีเซนเซอร์ใหม่หรือที่ปิดใช้'}</p>
      )}

      {!noNew && (
        <Section
          id="new-sensors"
          title="พบเซนเซอร์ใหม่"
          description={`เซนเซอร์ที่ gateway พบแต่ยังไม่อยู่ในศูนย์ใด${canEdit ? ' — เพิ่มเข้าศูนย์นี้ ถ้าเป็นของห้องอื่นให้ปิดใช้ชั่วคราว' : ''}`}
          tone={unassigned.length ? 'attention' : undefined}
        >
          <NewSensors room={room} sensors={sensors.unassigned} latest={sensors.latest} onChanged={sensors.reload} added={justAdded} setAdded={setJustAdded} />
        </Section>
      )}

      {sensors.ignored !== null && sensors.ignored.length > 0 && (
        <Section
          id="ignored-sensors"
          title="เซนเซอร์ที่ปิดใช้"
          description={`เซนเซอร์ที่ปิดใช้ชั่วคราวและไม่อยู่ในศูนย์ใด (เช่น ของห้องอื่นที่ gateway รับสัญญาณได้)${canEdit ? ' — เพิ่มเข้าศูนย์นี้ หรือเปิดใช้เพื่อกลับไปเป็นเซนเซอร์ใหม่' : ''}`}
        >
          <IgnoredSensors room={room} sensors={sensors.ignored} latest={sensors.latest} onChanged={sensors.reload} />
        </Section>
      )}

      {canEdit && (
        <section aria-labelledby="centre-danger-title" id="centre-danger" className="rounded-xl border border-red-200 bg-red-50/40 p-4 space-y-3">
          <h2 id="centre-danger-title" className="font-medium text-red-800">ลบศูนย์</h2>
          <ArchiveCentre room={room} />
        </section>
      )}
    </div>
  );
}
