import { test, expect } from 'vitest';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { createEventBus } from '../../../src/core/eventBus.js';
import { createFakeClock } from '../../../src/core/clock.js';
import { createSettingsRepo } from '../../../src/modules/settings/repo.js';
import { createDevicesRepo } from '../../../src/modules/devices/repo.js';
import { createRulesEngine } from '../../../src/modules/rules/engine.js';
import { createIncidentsService } from '../../../src/modules/incidents/service.js';
import { createNotifier } from '../../../src/modules/notifier/index.js';

// g1-false-alerts: no false "offline" incidents (morning start before the centre opens, gateway drop) — whole chain on a fake clock.
// Real cases: stf01 #41-44 / #50-51 (morning), #27-29 / #38-40 / #53-55 (sensors behind a dropped gateway).
const silent = { info() {}, warn() {}, error() {}, debug() {} };
const CONFIG = { telegramBotToken: 'T', publicBaseUrl: 'https://x', timezone: 'Asia/Bangkok' };
const MIN = 60000;
const bkk = (d, h, m, s = 0) => Date.UTC(2026, 10, d, h - 7, m, s); // Bangkok wall clock on 2026-11-<d>
const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, open_time: '08:30', close_time: '23:00' }));

// The night before (18/11) 22:50 the system was running and everything talked; then the PC was switched off.
function world({ hours = ALL_DAYS, sensors = 3 } = {}) {
  const db = openDb(':memory:');
  runMigrations(db);
  const bus = createEventBus();
  const clock = createFakeClock(bkk(18, 22, 50));
  const settings = createSettingsRepo(db);
  const devices = createDevicesRepo(db, { clock });
  devices.setRoomHours(1, hours);
  const gw = devices.touchGateway('Co-Working');
  const ids = [];
  for (let i = 0; i < sensors; i++) {
    const s = devices.ensureSensor({ mac: `a4c138000${i}00`, gatewayId: gw.id, label: `S${i + 1}` });
    devices.updateSensor(s.id, { roomId: 1, state: 'active' });
    ids.push(s.id);
  }
  const raw = (id) => db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp, battery) VALUES (?,?,?,?,?)').run(clock.now(), id, 24, 24, 80);
  for (const id of ids) raw(id);
  const gwTalk = () => devices.touchGateway('Co-Working');
  const gwLwt = (online) => { devices.touchGateway('Co-Working'); devices.setGatewayOnline('Co-Working', online); bus.emit('gateway.status', { gatewayId: gw.id, topic: 'Co-Working', online }); };
  return { db, bus, clock, devices, gw, ids, raw, gwTalk, gwLwt, settings };
}

// The server starts at `at`: engine + incidents + notifier, minute ticks every 60 s.
function boot(w, at) {
  w.clock.advance(at - w.clock.now()); // nothing is running yet: a plain jump
  const incidents = createIncidentsService({ db: w.db, bus: w.bus, clock: w.clock });
  const rules = createRulesEngine({ db: w.db, bus: w.bus, clock: w.clock, settings: w.settings, devices: w.devices });
  const notifier = createNotifier({ db: w.db, bus: w.bus, clock: w.clock, settings: w.settings, config: CONFIG, logger: silent, incidents, fetch: async () => ({}) });
  incidents.start(); rules.start(); notifier.start();
  w.clock.setInterval(() => w.bus.emit('minute.closed', { tsMin: w.clock.now() }), MIN);
  // each simulated minute: whoever is `alive` talks right before the tick
  w.alive = { gateway: true, sensors: new Set(w.ids) };
  w.clock.setInterval(() => {
    if (w.alive.gateway) w.gwTalk();
    if (w.alive.gateway) for (const id of w.alive.sensors) w.raw(id);
  }, MIN);
  w.incidents = incidents;
  w.notifier = notifier;
  w.stop = () => { incidents.stop(); rules.stop(); notifier.stop(); };
  return w;
}
const open = (w, type) => w.incidents.list({ type });
const all = (w) => w.incidents.list();

test('morning: server 08:09, gateway back 08:29, centre opens 08:30 -> no incident and no Telegram (stf01 #41-44)', async () => {
  const w = boot(world(), bkk(20, 8, 9));
  w.alive.gateway = false; // the hotspot is not up yet
  await w.clock.advance(20 * MIN); // 08:29
  w.alive.gateway = true;
  w.gwTalk();
  await w.clock.advance(40 * MIN); // 09:09
  expect(all(w)).toHaveLength(0);
  expect(w.notifier.queue.pendingCount()).toBe(0);
  w.stop();
});

test('morning: server 08:23, gateway at 08:44 (after the opening) -> one gateway incident, never one per sensor (stf01 #50-55)', async () => {
  const w = boot(world(), bkk(21, 8, 23));
  w.alive.gateway = false;
  await w.clock.advance(21 * MIN); // 08:44
  expect(open(w, 'sensor_offline')).toHaveLength(0);
  expect(open(w, 'gateway_offline')).toHaveLength(1); // 14 min after the opening it is a real outage
  const gwInc = open(w, 'gateway_offline')[0];
  expect(gwInc.detail.offlineSince).toBe(bkk(21, 8, 30)); // exactly the opening time: not "9 ชม." for the night, and not opening + grace_s
  w.alive.gateway = true;
  w.gwTalk();
  await w.clock.advance(10 * MIN);
  expect(open(w, 'sensor_offline')).toHaveLength(0);
  expect(open(w, 'gateway_offline')[0].state).toBe('auto_resolved');
  w.stop();
});

test('a sensor that stays silent after the opening opens its incident after after_s counted from 08:30, offlineSince 08:30', async () => {
  const w = boot(world(), bkk(20, 8, 9));
  w.alive.sensors.delete(w.ids[1]); // S2 never talks again
  await w.clock.advance(20 * MIN); // 08:29
  expect(all(w)).toHaveLength(0);
  await w.clock.advance(2 * MIN); // 08:31
  expect(all(w)).toHaveLength(0);
  await w.clock.advance(4 * MIN); // 08:35: > 3 min after 08:30
  const incs = open(w, 'sensor_offline');
  expect(incs).toHaveLength(1);
  expect(incs[0].target_id).toBe(w.ids[1]);
  expect(incs[0].detail.offlineSince).toBe(bkk(20, 8, 30));
  expect(incs[0].trigger_value).toBeLessThan(10 * 60); // seconds: minutes, not "9 ชม."
  w.stop();
});

test('closed centre at 02:00: silent sensors and a silent gateway open nothing (but a started server still waits its grace)', async () => {
  const w = boot(world(), bkk(20, 2, 0));
  w.alive.gateway = false;
  await w.clock.advance(30 * MIN);
  expect(all(w)).toHaveLength(0);
  w.stop();
});

test('a real outage during opening hours is still reported: gateway lost at 10:00 -> one gateway incident, none for the sensors', async () => {
  const w = boot(world(), bkk(20, 8, 40));
  await w.clock.advance(80 * MIN); // 10:00, everything fine
  expect(all(w)).toHaveLength(0);
  w.alive.gateway = false;
  w.gwLwt(false); // LWT at 10:00
  await w.clock.advance(1 * MIN);
  expect(all(w)).toHaveLength(0); // grace_s 120
  await w.clock.advance(3 * MIN); // 10:04
  expect(open(w, 'gateway_offline')).toHaveLength(1);
  await w.clock.advance(5 * MIN);
  expect(open(w, 'sensor_offline')).toHaveLength(0);
  w.stop();
});

test('a centre without opening hours works 24 h: after the start-up grace a silent gateway and sensors are reported as before', async () => {
  const w = boot(world({ hours: [] }), bkk(20, 2, 0));
  w.alive.gateway = false;
  await w.clock.advance(2 * MIN);
  expect(all(w)).toHaveLength(0); // start-up grace (after_s 3 min)
  await w.clock.advance(5 * MIN);
  expect(open(w, 'gateway_offline')).toHaveLength(1);
  w.stop();
});

test('24 h centre: a sensor silent behind a working gateway is reported after the start-up grace', async () => {
  const w = boot(world({ hours: [] }), bkk(20, 2, 0));
  w.alive.sensors.delete(w.ids[0]);
  await w.clock.advance(2 * MIN);
  expect(all(w)).toHaveLength(0);
  await w.clock.advance(8 * MIN); // the gateway reconnected at ~02:02: its sensors get after_s from then
  expect(open(w, 'sensor_offline')).toHaveLength(1);
  w.stop();
});

test('a gateway with no assigned sensor keeps today\'s behaviour (no opening-hours check), after the start-up grace', async () => {
  const w = world({ sensors: 0 });
  boot(w, bkk(20, 2, 0));
  w.alive.gateway = false;
  await w.clock.advance(8 * MIN);
  expect(open(w, 'gateway_offline')).toHaveLength(1);
  w.stop();
});

// ---- N1: a gateway drop must not open one sensor incident per sensor ---------------------------------------------------

test('N1 (19/11 11:17): gateway drops (LWT), its sensors fall silent a bit earlier -> only the gateway incident; recovery closes it quietly', async () => {
  const w = boot(world(), bkk(19, 10, 0));
  await w.clock.advance(74 * MIN + 23_000); // 11:14:23
  w.alive.gateway = false; // sensors and gateway stop...
  await w.clock.advance(44_000);
  w.gwLwt(false); // ...the broker notices at 11:15:07
  await w.clock.advance(5 * MIN);
  expect(open(w, 'gateway_offline')).toHaveLength(1);
  expect(open(w, 'sensor_offline')).toHaveLength(0);
  w.alive.gateway = true;
  w.gwLwt(true);
  await w.clock.advance(5 * MIN);
  expect(open(w, 'sensor_offline')).toHaveLength(0);
  expect(open(w, 'gateway_offline')[0].state).toBe('auto_resolved');
  w.stop();
});

test('N1 (21/11 08:42): gateway comes back at 08:44, sensors resume only a minute later -> no sensor incident', async () => {
  const w = boot(world(), bkk(21, 8, 0));
  await w.clock.advance(40 * MIN); // 08:40
  w.alive.gateway = false;
  w.gwLwt(false);
  await w.clock.advance(4 * MIN); // 08:44: gateway incident is open
  expect(open(w, 'gateway_offline')).toHaveLength(1);
  w.gwLwt(true); // the gateway is back, the sensors (BLE) take a while
  await w.clock.advance(1 * MIN + 10_000);
  w.alive.gateway = true; // sensors talk again 08:45:10
  for (const id of w.ids) w.raw(id);
  await w.clock.advance(6 * MIN);
  expect(open(w, 'sensor_offline')).toHaveLength(0);
  w.stop();
});

test('N1: gateway silent (no LWT, last message a little newer than the sensors\' last reading) -> still no sensor incident', async () => {
  const w = boot(world(), bkk(19, 14, 0));
  await w.clock.advance(30 * MIN);
  w.alive.gateway = false;
  await w.clock.advance(40_000);
  w.gwTalk(); // one last tele message after the sensors' last reading
  await w.clock.advance(10 * MIN);
  expect(open(w, 'sensor_offline')).toHaveLength(0);
  expect(open(w, 'gateway_offline')).toHaveLength(1);
  w.stop();
});

test('N1: gateway is fine but one sensor is dead -> its incident opens after after_s as before', async () => {
  const w = boot(world(), bkk(19, 14, 0));
  await w.clock.advance(10 * MIN);
  w.alive.sensors.delete(w.ids[2]);
  await w.clock.advance(5 * MIN);
  const incs = open(w, 'sensor_offline');
  expect(incs).toHaveLength(1);
  expect(incs[0].target_id).toBe(w.ids[2]);
  expect(open(w, 'gateway_offline')).toHaveLength(0);
  w.stop();
});

test('N1: a sensor incident that was already open before the gateway went down stays open', async () => {
  const w = boot(world(), bkk(19, 14, 0));
  await w.clock.advance(5 * MIN);
  w.alive.sensors.delete(w.ids[0]);
  await w.clock.advance(5 * MIN);
  expect(open(w, 'sensor_offline')).toHaveLength(1);
  w.alive.gateway = false;
  w.gwLwt(false);
  await w.clock.advance(10 * MIN);
  const incs = open(w, 'sensor_offline');
  expect(incs).toHaveLength(1);
  expect(incs[0].state).toBe('open');
  expect(open(w, 'gateway_offline')).toHaveLength(1);
  w.stop();
});

test('N1: a sensor heard by two gateways is still reported while only ONE of them is down', async () => {
  const w = boot(world(), bkk(19, 14, 0));
  const gw2 = w.devices.touchGateway('Second');
  const lastReading = bkk(18, 22, 50); // both gateways heard the sensor then; gateway 2 (the better one) is gone, gateway 1 works
  w.devices.noteHeard({ sensorId: w.ids[0], gatewayId: w.gw.id, rssi: -70, ts: lastReading });
  w.devices.noteHeard({ sensorId: w.ids[0], gatewayId: gw2.id, rssi: -50, ts: lastReading });
  w.alive.sensors.delete(w.ids[0]); // dead sensor
  expect(w.devices.getSensor(w.ids[0]).gateway_id).toBe(gw2.id);
  await w.clock.advance(10 * MIN);
  expect(open(w, 'sensor_offline').map((i) => i.target_id)).toEqual([w.ids[0]]);
  w.stop();
});

// review fix: the "gateway is down" check must not depend on the gateway rule alone. With gateway after_s 90 (allowed by the rules page)
// a gateway that talks once a minute was taken as down at every tick -> a dead sensor behind it was never reported.
const setGwAfter = (w, s) => w.db.prepare("UPDATE alert_rules SET params = json_set(params, '$.after_s', ?) WHERE rule_key = 'gateway_offline'").run(s);

test('review: gateway after_s 90 — a dead sensor behind a working gateway is still reported', async () => {
  const w = world();
  setGwAfter(w, 90);
  boot(w, bkk(19, 14, 0));
  await w.clock.advance(10 * MIN);
  w.alive.sensors.delete(w.ids[2]);
  await w.clock.advance(10 * MIN);
  expect(open(w, 'sensor_offline').map((i) => i.target_id)).toEqual([w.ids[2]]);
  expect(open(w, 'gateway_offline')).toHaveLength(0);
  w.stop();
});

test('review: gateway after_s 600 (longer than the sensor after_s 180) — a gateway drop still opens no sensor incident', async () => {
  const w = world();
  setGwAfter(w, 600);
  boot(w, bkk(19, 14, 0));
  await w.clock.advance(10 * MIN);
  w.alive.gateway = false; // silent, no LWT
  await w.clock.advance(15 * MIN);
  expect(open(w, 'sensor_offline')).toHaveLength(0);
  expect(open(w, 'gateway_offline')).toHaveLength(1);
  w.stop();
});

test('review: a gateway silent since the night opens its incident after after_s + grace_s from the opening (08:35), but offlineSince is the opening time 08:30', async () => {
  const w = boot(world(), bkk(21, 8, 23));
  w.alive.gateway = false;
  await w.clock.advance(10 * MIN); // 08:33: the centre is open, but the devices still have their time
  expect(all(w)).toHaveLength(0);
  await w.clock.advance(4 * MIN); // 08:37
  const gwInc = open(w, 'gateway_offline');
  expect(gwInc).toHaveLength(1);
  expect(gwInc[0].detail.offlineSince).toBe(bkk(21, 8, 30));
  expect(gwInc[0].opened_at).toBeGreaterThanOrEqual(bkk(21, 8, 35));
  w.stop();
});

test('review: a sensor still silent after its gateway came back opens after after_s from the return, but offlineSince / the duration start at its LAST READING', async () => {
  const w = boot(world(), bkk(21, 10, 0));
  await w.clock.advance(10 * MIN); // 10:10, everything fine
  expect(all(w)).toHaveLength(0);
  const lastRead = w.db.prepare('SELECT MAX(ts) AS ts FROM readings_raw WHERE sensor_id = ?').get(w.ids[0]).ts;
  w.alive.gateway = false;
  w.alive.sensors.delete(w.ids[0]); // this one is really dead
  w.gwLwt(false);
  await w.clock.advance(10 * MIN); // 10:20: gateway incident open
  expect(open(w, 'gateway_offline')).toHaveLength(1);
  expect(open(w, 'sensor_offline')).toHaveLength(0);
  w.alive.gateway = true; // the gateway is back, the other sensors talk again
  w.gwLwt(true);
  w.gwTalk();
  await w.clock.advance(5 * MIN); // after_s from the return has passed
  const incs = open(w, 'sensor_offline');
  expect(incs).toHaveLength(1);
  expect(incs[0].target_id).toBe(w.ids[0]);
  expect(incs[0].detail.offlineSince).toBe(lastRead); // not the moment the gateway came back
  expect(incs[0].trigger_value).toBeGreaterThanOrEqual(14 * 60); // the real silence (seconds), not "3 minutes"
  w.stop();
});

test('review: the evaluator reports `since` as offlineSince and counts the duration from it (lastTs only delays the incident)', async () => {
  const { sensorOffline } = await import('../../../src/modules/rules/evaluators.js');
  const params = { after_s: 180, never_grace_min: 60 };
  const out = sensorOffline(null, { lastTs: 5_000_000, now: 5_000_000 + 600_000, addedAt: null, since: 4_000_000 }, params);
  expect(out.detail.offlineSince).toBe(4_000_000);
  expect(out.value).toBe(Math.round((600_000 + 1_000_000) / 1000));
});
