import { describe, test, expect, beforeEach } from 'vitest';
import { openDb, runMigrations } from '../../src/core/db.js';
import { createFakeClock } from '../../src/core/clock.js';
import { createDevicesRepo } from '../../src/modules/devices/repo.js';

let db, repo, clock;
beforeEach(() => {
  db = openDb(':memory:');
  runMigrations(db);
  clock = createFakeClock(1_000_000);
  repo = createDevicesRepo(db, { clock });
});

test('touchGateway creates once and updates last_seen', async () => {
  const a = repo.touchGateway('gw_1');
  expect(a.topic).toBe('gw_1');
  expect(a.last_seen).toBe(1_000_000);
  await clock.advance(5000);
  const b = repo.touchGateway('gw_1');
  expect(b.id).toBe(a.id);
  expect(b.last_seen).toBe(1_005_000);
  expect(repo.listGateways()).toHaveLength(1);
});

test('touchGateway rejects bad topics', () => {
  expect(() => repo.touchGateway('bad topic!')).toThrow('invalid_gateway');
  expect(() => repo.touchGateway('')).toThrow('invalid_gateway');
});

test('setGatewayOnline toggles flag', () => {
  repo.touchGateway('gw_1');
  expect(repo.setGatewayOnline('gw_1', true).online).toBe(1);
  expect(repo.setGatewayOnline('gw_1', false).online).toBe(0);
});

test('ensureSensor creates unassigned, never overwrites admin name', () => {
  const gw = repo.touchGateway('gw_1');
  const first = repo.ensureSensor({ mac: 'a4c1384167e1', gatewayId: gw.id, label: 'MI_A' });
  expect(first.state).toBe('unassigned');
  expect(first.name).toBe('MI_A');
  repo.updateSensor(first.id, { name: 'โต๊ะกลาง' });
  const gw2 = repo.touchGateway('gw_2');
  const second = repo.ensureSensor({ mac: 'a4c1384167e1', gatewayId: gw2.id, label: 'OTHER' });
  expect(second.id).toBe(first.id);
  expect(second.name).toBe('โต๊ะกลาง');
  expect(second.gateway_id).toBe(gw2.id);
});

test('ensureSensor twice with different labels keeps first label', () => {
  const gw = repo.touchGateway('gw_1');
  repo.ensureSensor({ mac: 'aa', gatewayId: gw.id, label: 'first' });
  expect(repo.ensureSensor({ mac: 'aa', gatewayId: gw.id, label: 'second' }).name).toBe('first');
});

test('createSensor pre-registers by MAC: active with a centre, unassigned without; duplicate MAC is mac_taken', () => {
  const a = repo.createSensor({ mac: 'a4c1384167e1', name: 'โต๊ะกลาง', roomId: 1 });
  expect(a).toMatchObject({ mac: 'a4c1384167e1', name: 'โต๊ะกลาง', room_id: 1, state: 'active', gateway_id: null, offset_c: 0 });
  const b = repo.createSensor({ mac: 'a4c138ea7953', name: 'ใกล้ประตู', roomId: null });
  expect(b).toMatchObject({ room_id: null, state: 'unassigned' });
  expect(() => repo.createSensor({ mac: 'a4c1384167e1', name: 'ซ้ำ', roomId: null })).toThrow('mac_taken');
});

test('a pre-registered sensor is matched by MAC when its data arrives: admin name, centre and state are kept', () => {
  const pre = repo.createSensor({ mac: 'a4c1384167e1', name: 'โต๊ะกลาง', roomId: 1 });
  const gw = repo.touchGateway('gw_1');
  const seen = repo.ensureSensor({ mac: 'a4c1384167e1', gatewayId: gw.id, label: 'MI_A4C1384167E1' });
  expect(seen.id).toBe(pre.id);
  expect(seen).toMatchObject({ name: 'โต๊ะกลาง', room_id: 1, state: 'active', gateway_id: gw.id });
  expect(repo.listSensors({})).toHaveLength(1);
});

test('updateSensor: active needs a room', () => {
  const gw = repo.touchGateway('gw_1');
  const s = repo.ensureSensor({ mac: 'aa', gatewayId: gw.id, label: 'x' });
  expect(() => repo.updateSensor(s.id, { state: 'active' })).toThrow('sensor_needs_room');
  const ok = repo.updateSensor(s.id, { roomId: 1, state: 'active', x_m: 5, y_m: 3 });
  expect(ok.state).toBe('active');
  expect(ok.room_id).toBe(1);
});

test('updateSensor rejects coordinates outside the room', () => {
  const gw = repo.touchGateway('gw_1');
  const s = repo.ensureSensor({ mac: 'aa', gatewayId: gw.id, label: 'x' });
  repo.updateSensor(s.id, { roomId: 1 });
  expect(() => repo.updateSensor(s.id, { x_m: 24, y_m: 1 })).toThrow('out_of_room');
  expect(() => repo.updateSensor(s.id, { x_m: 1, y_m: -0.1 })).toThrow('out_of_room');
  expect(repo.updateSensor(s.id, { x_m: 23.88, y_m: 6.31 }).x_m).toBe(23.88);
});

test('listSensors filters; setSensorOffset stores offset and time', () => {
  const gw = repo.touchGateway('gw_1');
  const a = repo.ensureSensor({ mac: 'aa', gatewayId: gw.id, label: 'a' });
  repo.ensureSensor({ mac: 'bb', gatewayId: gw.id, label: 'b' });
  repo.updateSensor(a.id, { roomId: 1, state: 'active' });
  expect(repo.listSensors({ state: 'active' })).toHaveLength(1);
  expect(repo.listSensors({ roomId: 1 })).toHaveLength(1);
  expect(repo.listSensors({})).toHaveLength(2);
  repo.setSensorOffset(a.id, -0.5, 777);
  expect(repo.getSensor(a.id)).toMatchObject({ offset_c: -0.5, calibrated_at: 777 });
});

test('rooms: list, create, update', () => {
  expect(repo.listRooms()).toHaveLength(1);
  const r = repo.createRoom({ name: 'HQ', width_m: 10, depth_m: 5, height_m: 3, hours: [{ weekday: 1, open_time: '09:00', close_time: '17:00' }] });
  expect(repo.getRoom(r.id).name).toBe('HQ');
  expect(repo.updateRoom(r.id, { name: 'HQ2', width_m: 12 })).toMatchObject({ name: 'HQ2', width_m: 12 });
  expect(repo.getRoom(9999)).toBeUndefined();
});

test('AC units: create within room, out_of_room, soft delete', () => {
  const ac = repo.createAcUnit({ roomId: 1, code: 'AC-5', name: 'แอร์ 5', x_m: 1, y_m: 1 });
  expect(repo.listAcUnits(1)).toHaveLength(5);
  expect(() => repo.createAcUnit({ roomId: 1, code: 'AC-6', name: 'x', x_m: 99, y_m: 1 })).toThrow('out_of_room');
  expect(() => repo.updateAcUnit(ac.id, { y_m: 7 })).toThrow('out_of_room');
  expect(repo.updateAcUnit(ac.id, { x_m: 2 }).x_m).toBe(2);
  repo.deleteAcUnit(ac.id);
  expect(repo.listAcUnits(1)).toHaveLength(4);
  expect(db.prepare('SELECT active FROM ac_units WHERE id=?').get(ac.id).active).toBe(0);
});

describe('gateway online tracking', () => {
  test('a gateway that sends SENSOR data is online even if its LWT was missed', () => {
    const db = openDb(':memory:'); runMigrations(db);
    const devices = createDevicesRepo(db, { clock: { now: () => 1000 } });
    expect(devices.touchGateway('gw_online_test').online).toBe(1);
  });
  test('a SENSOR message after LWT Offline brings the gateway back online', () => {
    const db = openDb(':memory:'); runMigrations(db);
    const devices = createDevicesRepo(db, { clock: { now: () => 1000 } });
    devices.touchGateway('gw_back');
    devices.setGatewayOnline('gw_back', false);
    expect(devices.touchGateway('gw_back').online).toBe(1);
  });
});

describe('room hours', () => {
  const WEEKDAYS = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_time: '08:00', close_time: '20:00' }));

  test('getRoom/listRooms include hours sorted by weekday and hide the legacy columns', () => {
    const room = repo.getRoom(1);
    expect(room.hours).toEqual(WEEKDAYS);
    expect(room).not.toHaveProperty('open_time');
    expect(room).not.toHaveProperty('close_time');
    expect(room).not.toHaveProperty('open_days');
    expect(repo.listRooms()[0].hours).toEqual(WEEKDAYS);
  });

  test('setRoomHours replaces the whole set; empty = closed every day', () => {
    const next = [{ weekday: 6, open_time: '09:00', close_time: '13:00' }, { weekday: 1, open_time: '07:00', close_time: '18:00' }];
    expect(repo.setRoomHours(1, next).hours).toEqual([next[1], next[0]]);
    expect(repo.setRoomHours(1, []).hours).toEqual([]);
  });

  test('setRoomHours is atomic: an invalid row leaves the old set', () => {
    expect(() => repo.setRoomHours(1, [
      { weekday: 1, open_time: '08:00', close_time: '12:00' },
      { weekday: 2, open_time: '12:00', close_time: '08:00' },
    ])).toThrow('close_before_open');
    expect(repo.getRoom(1).hours).toEqual(WEEKDAYS);
  });

  test('createRoom accepts optional hours', () => {
    const r = repo.createRoom({ name: 'Sat', width_m: 5, depth_m: 5, height_m: 3, hours: [{ weekday: 6, open_time: '09:00', close_time: '13:00' }] });
    expect(r.hours).toEqual([{ weekday: 6, open_time: '09:00', close_time: '13:00' }]);
    expect(repo.createRoom({ name: 'None', width_m: 5, depth_m: 5, height_m: 3 }).hours).toEqual([]);
  });
});

describe('AC kind (cassette | wall)', () => {
  test('seeded and new ACs default to cassette with no facing/height', () => {
    expect(repo.listAcUnits(1).every((a) => a.kind === 'cassette' && a.facing_deg === null && a.mount_height_m === null)).toBe(true);
    expect(repo.createAcUnit({ roomId: 1, code: 'C', name: 'C', x_m: 5, y_m: 3 })).toMatchObject({ kind: 'cassette', facing_deg: null, mount_height_m: null });
  });
  test('wall AC: snapped to the wall, facing into the room, default height 2.2', () => {
    const ac = repo.createAcUnit({ roomId: 1, code: 'W1', name: 'W', x_m: 0.04, y_m: 3, kind: 'wall' });
    expect(ac).toMatchObject({ kind: 'wall', x_m: 0, y_m: 3, facing_deg: 0, mount_height_m: 2.2 });
    const top = repo.createAcUnit({ roomId: 1, code: 'W2', name: 'W', x_m: 5, y_m: 0, kind: 'wall', mount_height_m: 2.5 });
    expect(top).toMatchObject({ facing_deg: 90, mount_height_m: 2.5 });
  });
  test('wall AC must sit on a wall and below the ceiling', () => {
    expect(() => repo.createAcUnit({ roomId: 1, code: 'W', x_m: 5, y_m: 3, kind: 'wall' })).toThrow('ac_wall_required');
    expect(() => repo.createAcUnit({ roomId: 1, code: 'W', x_m: 0, y_m: 3, kind: 'wall', mount_height_m: 3.5 })).toThrow('invalid_mount_height');
  });
  test('update: cassette -> wall, move along/between walls re-derives facing, back to cassette clears the fields', () => {
    const ac = repo.createAcUnit({ roomId: 1, code: 'C', name: 'C', x_m: 0, y_m: 3 });
    const wall = repo.updateAcUnit(ac.id, { kind: 'wall' });
    expect(wall).toMatchObject({ kind: 'wall', facing_deg: 0, mount_height_m: 2.2 });
    expect(repo.updateAcUnit(ac.id, { x_m: 5, y_m: 0 })).toMatchObject({ kind: 'wall', x_m: 5, y_m: 0, facing_deg: 90 });
    expect(repo.updateAcUnit(ac.id, { mount_height_m: 2 }).mount_height_m).toBe(2);
    expect(() => repo.updateAcUnit(ac.id, { x_m: 5, y_m: 3 })).toThrow('ac_wall_required');
    expect(repo.updateAcUnit(ac.id, { kind: 'cassette' })).toMatchObject({ kind: 'cassette', facing_deg: null, mount_height_m: null });
    expect(repo.updateAcUnit(ac.id, { x_m: 6, y_m: 3 })).toMatchObject({ kind: 'cassette', x_m: 6 });
  });
  test('wall AC facing must match its wall (invalid_facing)', () => {
    expect(() => repo.createAcUnit({ roomId: 1, code: 'W', x_m: 0, y_m: 3, kind: 'wall', facing_deg: 180 })).toThrow('invalid_facing');
    const ac = repo.createAcUnit({ roomId: 1, code: 'W', x_m: 0, y_m: 3, kind: 'wall', facing_deg: 0 });
    expect(() => repo.updateAcUnit(ac.id, { facing_deg: 90 })).toThrow('invalid_facing');
    expect(repo.getAcUnit(ac.id).facing_deg).toBe(0);
  });
  test('shrinking the room refits wall ACs (right/bottom wall follow, height clamps) so the AC stays editable', () => {
    const room = repo.createRoom({ name: 'Shrink', width_m: 10, depth_m: 8, height_m: 3 });
    const right = repo.createAcUnit({ roomId: room.id, code: 'R', x_m: 10, y_m: 4, kind: 'wall', mount_height_m: 2.8 });
    const bottom = repo.createAcUnit({ roomId: room.id, code: 'B', x_m: 3, y_m: 8, kind: 'wall' });
    const cass = repo.createAcUnit({ roomId: room.id, code: 'C', x_m: 5, y_m: 4 });
    repo.updateRoom(room.id, { width_m: 6, depth_m: 5, height_m: 2.5 });
    expect(repo.getAcUnit(right.id)).toMatchObject({ kind: 'wall', x_m: 6, y_m: 4, facing_deg: 180, mount_height_m: 2.5 });
    expect(repo.getAcUnit(bottom.id)).toMatchObject({ x_m: 3, y_m: 5, facing_deg: 270, mount_height_m: 2.2 });
    expect(repo.getAcUnit(cass.id)).toMatchObject({ x_m: 5, y_m: 4 });
    expect(repo.updateAcUnit(right.id, { name: 'ใหม่' }).name).toBe('ใหม่'); // no longer throws
  });
  test('a room patch without size changes leaves wall ACs untouched', () => {
    const ac = repo.createAcUnit({ roomId: 1, code: 'W', x_m: 0, y_m: 3, kind: 'wall', mount_height_m: 2.4 });
    repo.updateRoom(1, { name: 'renamed' });
    expect(repo.getAcUnit(ac.id)).toMatchObject({ x_m: 0, y_m: 3, mount_height_m: 2.4 });
  });
});
