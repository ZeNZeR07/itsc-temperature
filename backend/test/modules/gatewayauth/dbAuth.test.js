import { test, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { systemClock } from '../../../src/core/clock.js';
import { createDevicesRepo } from '../../../src/modules/devices/repo.js';
import { createDbMqttAuth } from '../../../src/modules/gatewayauth/dbAuth.js';

test('dbAuth reads the gateway hashes live from the sqlite file; regenerating a password takes effect on the next connect', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mqttauth-'));
  const file = path.join(dir, 'itsc.sqlite');
  const db = openDb(file);
  let auth;
  try {
    runMigrations(db);
    const devices = createDevicesRepo(db, { clock: systemClock });
    const gw = devices.createGateway({ topic: 'esp32_lab1' });
    auth = createDbMqttAuth({ dbPath: file, backendUser: 'backend', backendPassword: 'be' });

    expect(auth.authenticate('esp32_lab1', 'anything')).toBeNull(); // no password yet
    devices.setGatewayMqttPassword(gw.id, 'first');
    expect(auth.authenticate('esp32_lab1', 'first')).toEqual({ kind: 'gateway', name: 'esp32_lab1' });
    devices.setGatewayMqttPassword(gw.id, 'second');
    expect(auth.authenticate('esp32_lab1', 'first')).toBeNull();
    expect(auth.authenticate('esp32_lab1', 'second')).toEqual({ kind: 'gateway', name: 'esp32_lab1' });
    expect(auth.authenticate('backend', 'be')).toEqual({ kind: 'backend', name: 'backend' });
    expect(auth.canPublish({ kind: 'gateway', name: 'esp32_lab1' }, 'tele/esp32_lab1/SENSOR')).toBe(true);
  } finally {
    auth?.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dbAuth with a missing database refuses gateways (only the backend gets in) instead of throwing', () => {
  const auth = createDbMqttAuth({ dbPath: path.join(os.tmpdir(), 'does-not-exist-itsc.sqlite'), backendUser: 'backend', backendPassword: 'be' });
  expect(auth.authenticate('esp32_lab1', 'x')).toBeNull();
  expect(auth.authenticate('backend', 'be')).toEqual({ kind: 'backend', name: 'backend' });
});

test('dbAuth: the first login with the PENDING password makes it the current one in the database (the old one stops working, cancel is then refused)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mqttauth-'));
  const file = path.join(dir, 'itsc.sqlite');
  const db = openDb(file);
  let auth;
  try {
    runMigrations(db);
    const devices = createDevicesRepo(db, { clock: systemClock });
    const gw = devices.createGateway({ topic: 'esp32_lab1' });
    devices.setGatewayMqttPassword(gw.id, 'old-pw');
    devices.setGatewayMqttPending(gw.id, 'new-pw');
    auth = createDbMqttAuth({ dbPath: file, backendUser: 'backend', backendPassword: 'be' });
    expect(auth.authenticate('esp32_lab1', 'old-pw')).toEqual({ kind: 'gateway', name: 'esp32_lab1' });
    expect(devices.getGatewayMqttPendingAt(gw.id)).not.toBeNull(); // the old password does not decide anything
    expect(auth.authenticate('esp32_lab1', 'new-pw')).toEqual({ kind: 'gateway', name: 'esp32_lab1' });
    expect(devices.getGatewayMqttPendingAt(gw.id)).toBeNull();
    expect(devices.getMqttHashesByTopic('esp32_lab1')).toHaveLength(1);
    expect(auth.authenticate('esp32_lab1', 'old-pw')).toBeNull();
    expect(auth.authenticate('esp32_lab1', 'new-pw')).toEqual({ kind: 'gateway', name: 'esp32_lab1' });
    expect(devices.clearGatewayMqttPending(gw.id)).toBe(false); // nothing left to cancel: the new password is the only one
    expect(devices.takeMqttPromoted(gw.id)).toBe(true); // the backend still gets to audit it
  } finally {
    auth?.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
