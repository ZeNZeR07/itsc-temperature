import { test, expect } from 'vitest';
import { openDb, runMigrations } from '../../src/core/db.js';
import { createEventBus } from '../../src/core/eventBus.js';
import { createFakeClock } from '../../src/core/clock.js';
import { createDevicesRepo } from '../../src/modules/devices/repo.js';
import { createIncidentsService } from '../../src/modules/incidents/service.js';
import { createDeviceLifecycle } from '../../src/modules/devices/lifecycle.js';

function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const bus = createEventBus();
  const clock = createFakeClock(Date.UTC(2026, 10, 3, 3, 0, 0));
  const devices = createDevicesRepo(db, { clock });
  const incidents = createIncidentsService({ db, bus, clock });
  incidents.start();
  const lifecycle = createDeviceLifecycle({ db, devices, incidents });
  const notes = [];
  bus.on('incident.notify', (p) => notes.push(p));
  const user = Number(db.prepare("INSERT INTO users(username, display_name, password_hash, role) VALUES ('adm','แอดมิน','x','admin')").run().lastInsertRowid);
  const gw = devices.touchGateway('gw_1');
  const s = devices.ensureSensor({ mac: 'a4c1384167e1', gatewayId: gw.id, label: 'โต๊ะกลาง' });
  devices.updateSensor(s.id, { roomId: 1, x_m: 5, y_m: 3, state: 'active' });
  const open = (type, targetKind, targetId, detail = {}) => bus.emit('rule.signal', { ruleKey: type, targetKind, targetId, signal: 'trigger', value: 1, detail });
  const states = () => db.prepare('SELECT type, target_kind, state FROM incidents ORDER BY id').all();
  return { db, bus, clock, devices, incidents, lifecycle, notes, user, gw, s, open, states };
}

test('disable keeps room and position; enable restores active (or unassigned without a centre)', () => {
  const e = setup();
  const off = e.lifecycle.updateSensor(e.s.id, { state: 'disabled' }, e.user);
  expect(off.sensor).toMatchObject({ state: 'disabled', room_id: 1, x_m: 5, y_m: 3 });
  const on = e.lifecycle.updateSensor(e.s.id, { state: 'active' }, e.user);
  expect(on.sensor).toMatchObject({ state: 'active', room_id: 1, x_m: 5, y_m: 3 });
  // no centre -> unassigned
  const loose = e.devices.createSensor({ mac: 'a4c138000001', name: 'ลอย' });
  e.lifecycle.updateSensor(loose.id, { state: 'disabled' }, e.user);
  expect(e.lifecycle.updateSensor(loose.id, { state: 'unassigned' }, e.user).sensor.state).toBe('unassigned');
});

test('disabling a sensor auto-closes its open and technician_requested incidents with a note, no notify', () => {
  const e = setup();
  e.open('temp_out_of_range', 'sensor', e.s.id, { roomId: 1 });
  e.open('low_battery', 'sensor', e.s.id, { roomId: 1 });
  e.incidents.requestTechnician(2, e.user);
  const other = e.devices.createSensor({ mac: 'a4c138000002', name: 'อีกตัว', roomId: 1 });
  e.open('temp_out_of_range', 'sensor', other.id, { roomId: 1 });
  e.notes.length = 0;
  const r = e.lifecycle.updateSensor(e.s.id, { state: 'disabled' }, e.user);
  expect(r.closedIncidents).toHaveLength(2);
  expect(e.states().map((x) => x.state)).toEqual(['resolved', 'resolved', 'open']);
  const ev = e.db.prepare("SELECT note, actor_user_id, action FROM incident_events WHERE action = 'resolved' ORDER BY id").all();
  expect(ev).toEqual([
    { note: 'ปิดอัตโนมัติ: ปิดใช้งานเซนเซอร์', actor_user_id: e.user, action: 'resolved' },
    { note: 'ปิดอัตโนมัติ: ปิดใช้งานเซนเซอร์', actor_user_id: e.user, action: 'resolved' },
  ]);
  expect(e.notes).toEqual([]);
});

test('moving a sensor out of its centre (roomId null / another centre) closes its incidents', () => {
  const e = setup();
  e.db.prepare("INSERT INTO rooms(id, name, width_m, depth_m, height_m) VALUES (2, 'ห้อง 2', 10, 10, 3)").run();
  e.open('temp_out_of_range', 'sensor', e.s.id, { roomId: 1 });
  const r = e.lifecycle.updateSensor(e.s.id, { roomId: null, x_m: null, y_m: null, state: 'unassigned' }, e.user);
  expect(r.closedIncidents).toHaveLength(1);
  expect(e.db.prepare('SELECT note FROM incident_events WHERE action = ?').get('resolved').note).toBe('ปิดอัตโนมัติ: ย้ายเซนเซอร์ออกจากศูนย์');
  e.lifecycle.updateSensor(e.s.id, { roomId: 1, x_m: 1, y_m: 1, state: 'active' }, e.user);
  e.open('sensor_offline', 'sensor', e.s.id, { roomId: 1 });
  const r2 = e.lifecycle.updateSensor(e.s.id, { roomId: 2, x_m: 1, y_m: 1 }, e.user);
  expect(r2.closedIncidents).toHaveLength(1);
});

test('renaming / repositioning an active sensor does not close anything', () => {
  const e = setup();
  e.open('temp_out_of_range', 'sensor', e.s.id, { roomId: 1 });
  const r = e.lifecycle.updateSensor(e.s.id, { name: 'ใหม่', x_m: 2, y_m: 2 }, e.user);
  expect(r.closedIncidents).toEqual([]);
  expect(e.states()[0].state).toBe('open');
});

test('disabling an AC (patch active=0) or deleting it closes its incidents, including ac_zone it belongs to', () => {
  const e = setup();
  const ac1 = e.devices.listAcUnits(1)[0];
  const ac2 = e.devices.listAcUnits(1)[1];
  e.open('ac_zone_hotter', 'ac', ac1.id, { roomId: 1, acIds: [ac1.id] });
  e.open('ac_baseline_dev', 'ac_zone', ac1.id, { roomId: 1, acIds: [ac1.id, ac2.id] });
  e.open('ac_slow_cooldown', 'ac_zone', ac2.id, { roomId: 1, acIds: [ac2.id] }); // unrelated
  const r = e.lifecycle.updateAc(ac2.id, { active: 0 }, e.user);
  expect(r.closedIncidents).toHaveLength(2); // the zone it is a member of + its own
  expect(e.states().map((x) => x.state)).toEqual(['open', 'resolved', 'resolved']);
  expect(e.db.prepare("SELECT note FROM incident_events WHERE action = 'resolved' LIMIT 1").get().note).toBe('ปิดอัตโนมัติ: ปิดใช้งานแอร์');
  const r2 = e.lifecycle.deleteAc(ac1.id, e.user);
  expect(r2.closedIncidents).toHaveLength(1);
  expect(e.states().every((x) => x.state === 'resolved')).toBe(true);
  // patching other fields of an active AC closes nothing
  const ac3 = e.devices.listAcUnits(1)[0];
  e.open('ac_zone_hotter', 'ac', ac3.id, { roomId: 1, acIds: [ac3.id] });
  expect(e.lifecycle.updateAc(ac3.id, { name: 'ชื่อใหม่' }, e.user).closedIncidents).toEqual([]);
});

test('deleting a gateway closes its incident, revokes the MQTT password, unlinks sensors and hides it; there is no way back', () => {
  const e = setup();
  e.devices.setGatewayMqttPassword(e.gw.id, 'secret');
  e.devices.noteHeard({ sensorId: e.s.id, gatewayId: e.gw.id, rssi: -50, ts: e.clock.now() });
  expect(e.devices.getSensor(e.s.id).gateway_id).toBe(e.gw.id);
  e.open('gateway_offline', 'gateway', e.gw.id, { topic: 'gw_1' });
  const r = e.lifecycle.deleteGateway(e.gw.id, e.user);
  expect(r.closedIncidents).toHaveLength(1);
  expect(r.unlinkedSensors).toBe(1);
  expect(r.gateway).toMatchObject({ id: e.gw.id, topic: 'gw_1' });
  expect(e.states()[0].state).toBe('resolved');
  expect(e.db.prepare("SELECT note FROM incident_events WHERE action = 'resolved'").get().note).toBe('ปิดอัตโนมัติ: ลบ gateway');
  expect(e.devices.listGateways()).toEqual([]);
  expect(e.devices.getGateway(e.gw.id)).toBeUndefined();
  expect(e.devices.getMqttHashByTopic('gw_1')).toBeNull();
  expect(e.devices.listGatewayMqtt()).toEqual([]); // no line in the Mosquitto passwd export
  expect(e.devices.getSensor(e.s.id).gateway_id).toBeNull();
  expect(e.devices.listSensorGateways(e.s.id)).toEqual([]);
  expect(e.db.prepare('SELECT COUNT(*) AS n FROM gateway_credentials').get().n).toBe(0);
  // nothing can bring it back: second delete / rename / password are not_found
  expect(() => e.lifecycle.deleteGateway(e.gw.id, e.user)).toThrow('not_found');
  expect(() => e.lifecycle.renameGateway(e.gw.id, 'x')).toThrow('not_found');
  expect(() => e.devices.setGatewayMqttPassword(e.gw.id, 'x')).toThrow('not_found');
  expect(() => e.lifecycle.deleteGateway(9999, e.user)).toThrow('not_found');
  expect(e.lifecycle.restoreGateway).toBeUndefined();
});

test('gateway name can be set', () => {
  const e = setup();
  expect(e.lifecycle.renameGateway(e.gw.id, 'ชั้น 1').name).toBe('ชั้น 1');
  expect(() => e.lifecycle.renameGateway(9999, 'x')).toThrow('not_found');
});

test('no repeat reminder after the target is disabled (auto close) ...', async () => {
  const e = setup();
  e.db.prepare("UPDATE alert_rules SET repeat_max = 5, repeat_interval_min = 30 WHERE rule_key = 'temp_out_of_range'").run();
  e.open('temp_out_of_range', 'sensor', e.s.id, { roomId: 1 });
  await e.clock.advance(31 * 60000);
  expect(e.notes.filter((n) => n.kind === 'reminder')).toHaveLength(1);
  e.lifecycle.updateSensor(e.s.id, { state: 'disabled' }, e.user);
  await e.clock.advance(180 * 60000);
  expect(e.notes.filter((n) => n.kind === 'reminder')).toHaveLength(1);
});

test('... and the reminder loop itself skips incidents whose target is no longer active (defence in depth)', async () => {
  const e = setup();
  e.db.prepare("UPDATE alert_rules SET repeat_max = 5, repeat_interval_min = 30 WHERE rule_key IN ('temp_out_of_range','gateway_offline','ac_zone_hotter')").run();
  const ac = e.devices.listAcUnits(1)[0];
  e.open('temp_out_of_range', 'sensor', e.s.id, { roomId: 1 });
  e.open('gateway_offline', 'gateway', e.gw.id, {});
  e.open('ac_zone_hotter', 'ac', ac.id, { roomId: 1, acIds: [ac.id] });
  // make the targets inactive behind the service's back (incidents stay 'open')
  e.db.prepare("UPDATE sensors SET state = 'disabled' WHERE id = ?").run(e.s.id);
  e.db.prepare('UPDATE gateways SET deleted_at = 1 WHERE id = ?').run(e.gw.id);
  e.db.prepare('UPDATE ac_units SET active = 0 WHERE id = ?').run(ac.id);
  await e.clock.advance(120 * 60000);
  expect(e.notes.filter((n) => n.kind === 'reminder')).toHaveLength(0);
  // a deleted sensor too
  e.db.prepare("UPDATE sensors SET state = 'active', deleted_at = 1 WHERE id = ?").run(e.s.id);
  await e.clock.advance(120 * 60000);
  expect(e.notes.filter((n) => n.kind === 'reminder')).toHaveLength(0);
  // control: a live target still gets reminders
  e.db.prepare('UPDATE sensors SET deleted_at = NULL WHERE id = ?').run(e.s.id);
  await e.clock.advance(5 * 60000);
  expect(e.notes.filter((n) => n.kind === 'reminder')).toHaveLength(1);
});

test('delete with no data at all removes the row for real', () => {
  const e = setup();
  const lone = e.devices.createSensor({ mac: 'a4c138000009', name: 'ไม่มีข้อมูล', roomId: 1 });
  const r = e.lifecycle.deleteSensor(lone.id, e.user);
  expect(r.mode).toBe('hard');
  expect(e.db.prepare('SELECT COUNT(*) AS n FROM sensors WHERE id = ?').get(lone.id).n).toBe(0);
});

test.each([
  ['readings_raw', (db, id) => db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp) VALUES (1, ?, 20, 20)').run(id)],
  ['readings_1m', (db, id) => db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, samples) VALUES (60000, ?, 20, 20, 20, 1)').run(id)],
  ['incidents', (db, id) => db.prepare("INSERT INTO incidents(type, target_kind, target_id, state, opened_at) VALUES ('sensor_offline','sensor',?, 'resolved', 1)").run(id)],
  ['calibration', (db, id) => db.prepare('INSERT INTO calibration_sessions(sensor_id, started_at) VALUES (?, 1)').run(id)],
])('delete of a sensor with %s soft-deletes (row kept, deleted_at set, out of every list)', (_n, addData) => {
  const e = setup();
  addData(e.db, e.s.id);
  const r = e.lifecycle.deleteSensor(e.s.id, e.user);
  expect(r.mode).toBe('soft');
  const row = e.db.prepare('SELECT * FROM sensors WHERE id = ?').get(e.s.id);
  expect(row).toMatchObject({ deleted_at: e.clock.now(), state: 'unassigned', x_m: null, y_m: null });
  expect(e.devices.listSensors().map((x) => x.id)).not.toContain(e.s.id);
  expect(e.devices.listSensors({ roomId: 1 })).toEqual([]);
  expect(e.devices.listSensors({ includeDeleted: true }).map((x) => x.id)).toContain(e.s.id);
  expect(() => e.lifecycle.deleteSensor(e.s.id, e.user)).toThrow('not_found');
  expect(() => e.lifecycle.updateSensor(e.s.id, { name: 'x' }, e.user)).toThrow('not_found');
});

test('delete closes the sensor incidents with its own note, and the incident keeps showing the name with (ลบแล้ว)', () => {
  const e = setup();
  e.open('temp_out_of_range', 'sensor', e.s.id, { roomId: 1 });
  const r = e.lifecycle.deleteSensor(e.s.id, e.user);
  expect(r.closedIncidents).toHaveLength(1);
  expect(e.db.prepare("SELECT note FROM incident_events WHERE action = 'resolved'").get().note).toBe('ปิดอัตโนมัติ: ลบเซนเซอร์');
  expect(e.incidents.list()[0].target.name).toBe('โต๊ะกลาง (ลบแล้ว)');
  expect(e.incidents.list({ roomId: 1 })).toHaveLength(1); // history stays attributed to the centre
});

test('re-adding the same MAC restores the soft-deleted record instead of mac_taken', () => {
  const e = setup();
  e.db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp) VALUES (1, ?, 20, 20)').run(e.s.id);
  e.lifecycle.deleteSensor(e.s.id, e.user);
  const back = e.devices.createSensor({ mac: 'a4c1384167e1', name: 'กลับมา', roomId: 1 });
  expect(back).toMatchObject({ id: e.s.id, name: 'กลับมา', state: 'active', room_id: 1, deleted_at: null, x_m: null, registered: 1 });
  expect(e.devices.listSensors().map((x) => x.id)).toContain(e.s.id);
  // without a centre -> unassigned
  e.lifecycle.deleteSensor(e.s.id, e.user);
  expect(e.devices.createSensor({ mac: 'a4c1384167e1', name: 'ลอย' })).toMatchObject({ state: 'unassigned', room_id: null, deleted_at: null });
  // a live MAC is still taken
  expect(() => e.devices.createSensor({ mac: 'a4c1384167e1', name: 'ซ้ำ' })).toThrow('mac_taken');
});

test('a discovered (registered=0) sensor is always soft-deleted; hearing it again makes it a discovered sensor again (t22)', () => {
  const e = setup();
  const gw = e.devices.touchGateway('gw_1');
  const found = e.devices.ensureSensor({ mac: 'a4c138000777', gatewayId: gw.id, label: 'MI_A4C138000777' });
  expect(found.registered).toBe(0);
  expect(e.lifecycle.deleteSensor(found.id, e.user).mode).toBe('soft');
  expect(e.devices.listSensors().map((x) => x.mac)).not.toContain('a4c138000777');
  const again = e.devices.ensureSensor({ mac: 'a4c138000777', gatewayId: gw.id, label: 'MI_A4C138000777' });
  expect(again).toMatchObject({ id: found.id, deleted_at: null, registered: 0, room_id: null, x_m: null, y_m: null, state: 'unassigned', name: 'MI_A4C138000777' });
  expect(again.rediscovered).toBe(true);
  expect(found.rediscovered).toBeUndefined();
  expect(e.devices.ensureSensor({ mac: 'a4c138000777', gatewayId: gw.id, label: 'x' }).rediscovered).toBeUndefined(); // only the call that brought it back
  expect(e.db.prepare('SELECT COUNT(*) AS n FROM sensors WHERE mac = ?').get('a4c138000777').n).toBe(1);
});

test('touchGateway: a deleted gateway\'s topic comes back as a NEW unknown gateway (the deleted row stays hidden)', () => {
  const e = setup();
  e.lifecycle.deleteGateway(e.gw.id, e.user);
  const again = e.devices.touchGateway('gw_1');
  expect(again.id).not.toBe(e.gw.id);
  expect(again).toMatchObject({ topic: 'gw_1', deleted_at: null, name: 'gw_1' });
  expect(e.devices.getMqttHashByTopic('gw_1')).toBeNull(); // the old password does not carry over
  expect(e.devices.listGateways().map((g) => g.id)).toEqual([again.id]);
  expect(e.db.prepare('SELECT topic FROM gateways WHERE id = ?').get(e.gw.id).topic).toBe(`gw_1~deleted~${e.gw.id}`);
});
