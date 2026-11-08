import { describe, test, expect, beforeEach } from 'vitest';
import { openDb, runMigrations } from '../../src/core/db.js';
import { createFakeClock } from '../../src/core/clock.js';
import { createEventBus } from '../../src/core/eventBus.js';
import { createDevicesRepo } from '../../src/modules/devices/repo.js';
import { createIncidentsService } from '../../src/modules/incidents/service.js';
import { createRoomArchive } from '../../src/modules/devices/archive.js';

let db, devices, incidents, archive, clock, bus, events;
beforeEach(() => {
  db = openDb(':memory:');
  runMigrations(db);
  db.prepare("INSERT INTO users(id, username, display_name, password_hash, role) VALUES (7, 'adm', 'Adm', 'x', 'admin')").run();
  clock = createFakeClock(5_000_000);
  bus = createEventBus();
  events = [];
  bus.on('incident.changed', (e) => events.push(['changed', e]));
  bus.on('incident.notify', (e) => events.push(['notify', e]));
  devices = createDevicesRepo(db, { clock });
  incidents = createIncidentsService({ db, bus, clock });
  archive = createRoomArchive({ db, devices, incidents, clock });
});

const newRoom = () => devices.createRoom({ name: 'ศูนย์ทดสอบ', width_m: 10, depth_m: 6, height_m: 3 });
const trigger = (ruleKey, targetKind, targetId, detail) =>
  incidents.onSignal({ ruleKey, targetKind, targetId, signal: 'trigger', value: 30, detail });

describe('repo', () => {
  test('rooms.archived_at exists, default null', () => {
    expect(devices.getRoom(1).archived_at).toBeNull();
  });

  test('listRooms excludes archived by default; archived:true returns only archived', () => {
    const r = newRoom();
    archive.archive(r.id, 7);
    expect(devices.listRooms().map((x) => x.id)).toEqual([1]);
    expect(devices.listRooms({ archived: true }).map((x) => x.id)).toEqual([r.id]);
    expect(devices.listRooms({ archived: true })[0].archived_at).toBe(5_000_000);
  });

  test('getRoom still returns an archived room (history by URL)', () => {
    const r = newRoom();
    archive.archive(r.id, 7);
    expect(devices.getRoom(r.id)).toMatchObject({ id: r.id, name: 'ศูนย์ทดสอบ', archived_at: 5_000_000 });
  });
});

describe('archive', () => {
  test('preview counts sensors, active ACs and open incidents', () => {
    const r = newRoom();
    devices.createAcUnit({ roomId: r.id, code: 'A1', x_m: 2, y_m: 2 });
    const a2 = devices.createAcUnit({ roomId: r.id, code: 'A2', x_m: 4, y_m: 2 });
    devices.deleteAcUnit(a2.id); // an inactive AC is not counted
    const s = devices.createSensor({ mac: 'aabbccddeeff', name: 's1', roomId: r.id });
    trigger('temp_out_of_range', 'sensor', s.id, { roomId: r.id });
    expect(archive.preview(r.id)).toEqual({ sensors: 1, acUnits: 1, openIncidents: 1 });
  });

  test('archive sets archived_at, unassigns sensors (keeps offset), keeps ACs and hours', () => {
    const r = devices.createRoom({ name: 'X', width_m: 10, depth_m: 6, height_m: 3, hours: [{ weekday: 1, open_time: '08:00', close_time: '17:00' }] });
    devices.createAcUnit({ roomId: r.id, code: 'A1', x_m: 2, y_m: 2 });
    const s = devices.createSensor({ mac: 'aabbccddeeff', name: 's1', roomId: r.id });
    devices.updateSensor(s.id, { x_m: 3, y_m: 3 });
    devices.setSensorOffset(s.id, 0.7, 123);
    const off = devices.createSensor({ mac: '112233445566', name: 'off', roomId: r.id });
    devices.updateSensor(off.id, { state: 'disabled' });
    archive.archive(r.id, 7);
    expect(devices.getSensor(s.id)).toMatchObject({ room_id: null, state: 'unassigned', x_m: null, y_m: null, offset_c: 0.7 });
    expect(devices.getSensor(off.id)).toMatchObject({ room_id: null, state: 'disabled' });
    expect(devices.listAcUnits(r.id)).toHaveLength(1);
    expect(devices.getRoom(r.id).hours).toHaveLength(1);
    expect(db.prepare('SELECT COUNT(*) AS n FROM rooms').get().n).toBe(2); // never deleted
  });

  test('archive closes active incidents with the note, sends no notification, keeps the timeline', () => {
    const r = newRoom();
    const ac = devices.createAcUnit({ roomId: r.id, code: 'A1', x_m: 2, y_m: 2 });
    const s = devices.createSensor({ mac: 'aabbccddeeff', name: 's1', roomId: r.id });
    trigger('temp_out_of_range', 'sensor', s.id, { roomId: r.id });
    trigger('ac_zone_hotter', 'ac', ac.id, { roomId: r.id, acIds: [ac.id], codes: 'A1' });
    const other = devices.createSensor({ mac: '112233445566', name: 'other', roomId: 1 });
    trigger('temp_out_of_range', 'sensor', other.id, { roomId: 1 });
    events.length = 0;
    archive.archive(r.id, 7);
    const rows = db.prepare('SELECT id, state, closed_at FROM incidents ORDER BY id').all();
    expect(rows.map((x) => x.state)).toEqual(['resolved', 'resolved', 'open']);
    expect(rows[0].closed_at).toBe(5_000_000);
    const ev = db.prepare("SELECT actor_user_id, action, note FROM incident_events WHERE incident_id = 1 AND action = 'resolved'").all();
    expect(ev).toEqual([{ actor_user_id: 7, action: 'resolved', note: 'ศูนย์ถูกลบ' }]);
    expect(events.filter(([k]) => k === 'notify')).toEqual([]);
    expect(events.filter(([k]) => k === 'changed')).toHaveLength(2);
  });

  test('incidents of an archived room stay listed by roomId and show the room as archived', () => {
    const r = newRoom();
    const s = devices.createSensor({ mac: 'aabbccddeeff', name: 's1', roomId: r.id });
    trigger('temp_out_of_range', 'sensor', s.id, { roomId: r.id });
    archive.archive(r.id, 7);
    const list = incidents.list({ roomId: r.id });
    expect(list).toHaveLength(1);
    expect(list[0].target).toMatchObject({ roomId: r.id, roomName: 'ศูนย์ทดสอบ', roomArchived: true });
    expect(incidents.get(list[0].id).target.roomArchived).toBe(true);
  });

  test('unknown -> not_found, twice -> already_archived', () => {
    expect(() => archive.archive(999, 1)).toThrow('not_found');
    expect(() => archive.preview(999)).toThrow('not_found');
    const r = newRoom();
    archive.archive(r.id, 7);
    expect(() => archive.archive(r.id, 7)).toThrow('already_archived');
  });
});

describe('restore', () => {
  test('clears archived_at, does not re-attach sensors; live room -> not_archived; unknown -> not_found', () => {
    const r = newRoom();
    const s = devices.createSensor({ mac: 'aabbccddeeff', name: 's1', roomId: r.id });
    archive.archive(r.id, 7);
    const back = archive.restore(r.id);
    expect(back.archived_at).toBeNull();
    expect(devices.listRooms().map((x) => x.id)).toContain(r.id);
    expect(devices.getSensor(s.id).room_id).toBeNull();
    expect(() => archive.restore(r.id)).toThrow('not_archived');
    expect(() => archive.restore(999)).toThrow('not_found');
  });
});

describe('an archived centre cannot receive sensors', () => {
  test('updateSensor / createSensor into an archived room -> room_archived', () => {
    const r = newRoom();
    const s = devices.createSensor({ mac: 'aabbccddeeff', name: 's1', roomId: null });
    archive.archive(r.id, 7);
    expect(() => devices.updateSensor(s.id, { roomId: r.id })).toThrow('room_archived');
    expect(() => devices.createSensor({ mac: '112233445566', name: 'n', roomId: r.id })).toThrow('room_archived');
  });
});
