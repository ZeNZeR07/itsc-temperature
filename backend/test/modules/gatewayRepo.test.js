import { describe, test, expect, beforeEach } from 'vitest';
import { openDb, runMigrations } from '../../src/core/db.js';
import { createFakeClock } from '../../src/core/clock.js';
import { createDevicesRepo } from '../../src/modules/devices/repo.js';
import { verifyMqttPassword } from '../../src/modules/gatewayauth/password.js';

let db, repo, clock;
beforeEach(() => {
  db = openDb(':memory:');
  runMigrations(db);
  clock = createFakeClock(10_000_000);
  repo = createDevicesRepo(db, { clock });
});

describe('createGateway', () => {
  test('creates an offline gateway that never talked (so its MQTT password can be made before install)', () => {
    const g = repo.createGateway({ topic: 'esp32_lab1', name: 'ห้องแล็บ 1' });
    expect(g).toMatchObject({ topic: 'esp32_lab1', name: 'ห้องแล็บ 1', online: 0, last_seen: null, deleted_at: null });
    expect(repo.listGateways()).toHaveLength(1);
  });
  test('rejects a bad topic and a duplicate; the name defaults to the topic', () => {
    expect(() => repo.createGateway({ topic: 'bad topic!' })).toThrow('invalid_gateway');
    expect(repo.createGateway({ topic: 'gw1' }).name).toBe('gw1');
    expect(() => repo.createGateway({ topic: 'gw1' })).toThrow('gateway_exists');
  });
  test('data from a gateway created this way is accepted by touchGateway (same row, now online)', () => {
    const g = repo.createGateway({ topic: 'gw1' });
    const t = repo.touchGateway('gw1');
    expect(t.id).toBe(g.id);
    expect(t.online).toBe(1);
  });
});

describe('gateway MQTT credentials', () => {
  test('setGatewayMqttPassword stores only a hash; verifying works; regenerating replaces it', () => {
    const g = repo.touchGateway('gw1');
    expect(repo.getGatewayMqttInfo(g.id)).toEqual({ hasPassword: false, setAt: null });
    const first = repo.setGatewayMqttPassword(g.id, 'pw-one');
    expect(first.setAt).toBe(10_000_000);
    const hash1 = repo.getMqttHashByTopic('gw1');
    expect(hash1).not.toContain('pw-one');
    expect(verifyMqttPassword('pw-one', hash1)).toBe(true);
    clock.advance(1000);
    repo.setGatewayMqttPassword(g.id, 'pw-two');
    const hash2 = repo.getMqttHashByTopic('gw1');
    expect(verifyMqttPassword('pw-one', hash2)).toBe(false);
    expect(verifyMqttPassword('pw-two', hash2)).toBe(true);
    expect(repo.getGatewayMqttInfo(g.id)).toEqual({ hasPassword: true, setAt: 10_001_000 });
  });
  test('the hash is never part of a gateway row', () => {
    const g = repo.touchGateway('gw1');
    repo.setGatewayMqttPassword(g.id, 'pw');
    expect(JSON.stringify(repo.listGateways())).not.toContain('$7$');
    expect(JSON.stringify(repo.getGateway(g.id))).not.toContain('$7$');
  });
  test('unknown gateway: getMqttHashByTopic is null, setGatewayMqttPassword is not_found', () => {
    expect(repo.getMqttHashByTopic('nope')).toBeNull();
    expect(() => repo.setGatewayMqttPassword(99, 'x')).toThrow('not_found');
  });
  test('listGatewayMqtt gives every live gateway with its hash for the Mosquitto export', () => {
    const a = repo.touchGateway('gw_a');
    repo.touchGateway('gw_b');
    repo.setGatewayMqttPassword(a.id, 'pw');
    const rows = repo.listGatewayMqtt();
    expect(rows.map((r) => r.topic)).toEqual(['gw_a', 'gw_b']);
    expect(rows[0].hash).toMatch(/^\$7\$/);
    expect(rows[1].hash).toBeNull();
  });
});

describe('which gateways hear a sensor', () => {
  let sensor, gw1, gw2;
  beforeEach(() => {
    gw1 = repo.touchGateway('gw1');
    gw2 = repo.touchGateway('gw2');
    sensor = repo.ensureSensor({ mac: 'a4c1384167e1', gatewayId: gw1.id, label: 'S' });
  });

  test('noteHeard keeps one row per sensor+gateway with the last RSSI', () => {
    repo.noteHeard({ sensorId: sensor.id, gatewayId: gw1.id, rssi: -80, ts: 10_000_000 });
    repo.noteHeard({ sensorId: sensor.id, gatewayId: gw1.id, rssi: -70, ts: 10_005_000 });
    repo.noteHeard({ sensorId: sensor.id, gatewayId: gw2.id, rssi: -60, ts: 10_006_000 });
    const list = repo.listSensorGateways(sensor.id);
    expect(list).toHaveLength(2);
    expect(list.find((g) => g.gatewayId === gw1.id)).toMatchObject({ topic: 'gw1', rssi: -70, lastSeen: 10_005_000 });
  });

  test('the gateway "used" for the sensor is the one with the best RSSI heard recently; it does not flap between messages', () => {
    repo.noteHeard({ sensorId: sensor.id, gatewayId: gw1.id, rssi: -80, ts: 10_000_000 });
    expect(repo.getSensor(sensor.id).gateway_id).toBe(gw1.id);
    repo.noteHeard({ sensorId: sensor.id, gatewayId: gw2.id, rssi: -60, ts: 10_001_000 });
    expect(repo.getSensor(sensor.id).gateway_id).toBe(gw2.id);
    repo.noteHeard({ sensorId: sensor.id, gatewayId: gw1.id, rssi: -80, ts: 10_002_000 });
    expect(repo.getSensor(sensor.id).gateway_id).toBe(gw2.id);
    expect(repo.listSensorGateways(sensor.id).filter((g) => g.used).map((g) => g.topic)).toEqual(['gw2']);
  });

  test('without RSSI the first gateway keeps the sensor; a gateway not heard for a while loses it', () => {
    repo.noteHeard({ sensorId: sensor.id, gatewayId: gw1.id, rssi: null, ts: 10_000_000 });
    repo.noteHeard({ sensorId: sensor.id, gatewayId: gw2.id, rssi: null, ts: 10_001_000 });
    expect(repo.getSensor(sensor.id).gateway_id).toBe(gw1.id);
    // gw1 silent for > 10 min while gw2 keeps hearing the sensor
    const later = 10_000_000 + 11 * 60_000;
    repo.noteHeard({ sensorId: sensor.id, gatewayId: gw2.id, rssi: null, ts: later });
    expect(repo.getSensor(sensor.id).gateway_id).toBe(gw2.id);
  });

  test('ensureSensor no longer moves an existing sensor to whichever gateway spoke last', () => {
    repo.ensureSensor({ mac: 'a4c1384167e1', gatewayId: gw2.id, label: 'S' });
    expect(repo.getSensor(sensor.id).gateway_id).toBe(gw1.id);
  });

  test('a pre-registered sensor (no gateway yet) takes the first gateway that hears it', () => {
    const pre = repo.createSensor({ mac: 'a4c138000009', name: 'x' });
    expect(pre.gateway_id).toBeNull();
    repo.ensureSensor({ mac: 'a4c138000009', gatewayId: gw2.id, label: 'x' });
    expect(repo.getSensor(pre.id).gateway_id).toBe(gw2.id);
  });
});

describe('pending MQTT password (t14: remote "เปลี่ยนรหัส MQTT")', () => {
  test('the pending hash lives next to the current one; both are accepted until it is promoted', () => {
    const g = repo.createGateway({ topic: 'gw1' });
    repo.setGatewayMqttPassword(g.id, 'old-password');
    clock.advance?.(1000);
    const { pendingAt } = repo.setGatewayMqttPending(g.id, 'new-password');
    expect(repo.getGatewayMqttPendingAt(g.id)).toBe(pendingAt);
    const hashes = repo.getMqttHashesByTopic('gw1');
    expect(hashes).toHaveLength(2);
    expect(hashes.some((h) => verifyMqttPassword('old-password', h))).toBe(true);
    expect(hashes.some((h) => verifyMqttPassword('new-password', h))).toBe(true);
    // the Mosquitto export can hold one password per user: the new one
    expect(verifyMqttPassword('new-password', repo.listGatewayMqtt()[0].hash)).toBe(true);
  });
  test('promote makes the new password the only one; clear drops it and keeps the old one', () => {
    const g = repo.createGateway({ topic: 'gw1' });
    repo.setGatewayMqttPassword(g.id, 'old-password');
    repo.setGatewayMqttPending(g.id, 'new-password');
    repo.clearGatewayMqttPending(g.id);
    expect(repo.getMqttHashesByTopic('gw1')).toHaveLength(1);
    expect(verifyMqttPassword('old-password', repo.getMqttHashByTopic('gw1'))).toBe(true);
    repo.setGatewayMqttPending(g.id, 'new-password');
    expect(repo.promoteGatewayMqttPending(g.id)).toBe(true);
    expect(repo.promoteGatewayMqttPending(g.id)).toBe(false); // nothing pending any more
    expect(repo.getMqttHashesByTopic('gw1')).toHaveLength(1);
    expect(verifyMqttPassword('new-password', repo.getMqttHashByTopic('gw1'))).toBe(true);
    expect(repo.getGatewayMqttPendingAt(g.id)).toBeNull();
  });
  test('the Mosquitto export marks a pending password; an Online after that promotes it (only the new hash was in the file), an Online before does not', () => {
    const g = repo.createGateway({ topic: 'gw1' });
    repo.setGatewayMqttPassword(g.id, 'old-password');
    repo.setGatewayMqttPending(g.id, 'new-password');
    expect(repo.promoteExportedMqttPending(g.id)).toBe(false); // not exported yet: the old password may still be the one in use
    expect(repo.markMqttPendingExported()).toBe(1);
    expect(repo.markMqttPendingExported()).toBe(0); // already marked
    expect(repo.getMqttHashesByTopic('gw1')).toHaveLength(2);
    expect(repo.promoteExportedMqttPending(g.id)).toBe(true);
    expect(verifyMqttPassword('new-password', repo.getMqttHashByTopic('gw1'))).toBe(true);
    expect(repo.getGatewayMqttPendingAt(g.id)).toBeNull();
  });
  test('a new pending password or a cancel resets the exported mark; takeMqttPromoted reports a promotion once', () => {
    const g = repo.createGateway({ topic: 'gw1' });
    repo.setGatewayMqttPassword(g.id, 'old-password');
    repo.setGatewayMqttPending(g.id, 'new-password');
    repo.markMqttPendingExported();
    repo.clearGatewayMqttPending(g.id);
    repo.setGatewayMqttPending(g.id, 'newer-password');
    expect(repo.promoteExportedMqttPending(g.id)).toBe(false);
    expect(repo.takeMqttPromoted(g.id)).toBe(false);
    expect(repo.promoteGatewayMqttPending(g.id)).toBe(true);
    expect(repo.takeMqttPromoted(g.id)).toBe(true);
    expect(repo.takeMqttPromoted(g.id)).toBe(false);
  });
  test('needs an existing password; a plain "สร้างรหัสผ่านใหม่" discards a pending one', () => {
    const g = repo.createGateway({ topic: 'gw1' });
    expect(() => repo.setGatewayMqttPending(g.id, 'x-password')).toThrow('no_password');
    repo.setGatewayMqttPassword(g.id, 'old-password');
    repo.setGatewayMqttPending(g.id, 'new-password');
    repo.setGatewayMqttPassword(g.id, 'third-password');
    expect(repo.getMqttHashesByTopic('gw1')).toHaveLength(1);
    expect(repo.getGatewayMqttPendingAt(g.id)).toBeNull();
  });
});
