import { test, expect } from 'vitest';
import { openDb, runMigrations } from '../../../src/core/db.js';
import { createEventBus } from '../../../src/core/eventBus.js';
import { createFakeClock } from '../../../src/core/clock.js';
import { createSettingsRepo } from '../../../src/modules/settings/repo.js';
import { createDevicesRepo } from '../../../src/modules/devices/repo.js';
import { createRulesEngine } from '../../../src/modules/rules/engine.js';
import { createIncidentsService } from '../../../src/modules/incidents/service.js';
import { createNotifier } from '../../../src/modules/notifier/index.js';

// b8-temp-hours: temp_out_of_range is checked only while the centre is open — whole chain on a fake clock.
const silent = { info() {}, warn() {}, error() {}, debug() {} };
const CONFIG = { telegramBotToken: 'T', publicBaseUrl: 'https://x', timezone: 'Asia/Bangkok' };
const MIN = 60000;
const bkk = (d, h, m) => Date.UTC(2026, 10, d, h - 7, m, 0);
const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, open_time: '08:30', close_time: '23:00' }));

function world({ hours = ALL_DAYS, at = bkk(20, 23, 0) } = {}) {
  const db = openDb(':memory:');
  runMigrations(db);
  const bus = createEventBus();
  const clock = createFakeClock(at);
  const settings = createSettingsRepo(db);
  const devices = createDevicesRepo(db, { clock });
  devices.setRoomHours(1, hours);
  const gw = devices.touchGateway('gw');
  const s = devices.ensureSensor({ mac: 'a4c138000100', gatewayId: gw.id, label: 'S1' });
  devices.updateSensor(s.id, { roomId: 1, state: 'active' });
  const incidents = createIncidentsService({ db, bus, clock });
  const rules = createRulesEngine({ db, bus, clock, settings, devices });
  const notifier = createNotifier({ db, bus, clock, settings, config: CONFIG, logger: silent, incidents, fetch: async () => ({}) });
  incidents.start(); rules.start(); notifier.start();
  let temp = 24;
  const w = { db, clock, incidents, notifier, rules, setTemp: (t) => { temp = t; }, sensorId: s.id };
  // each simulated minute: the gateway + sensor talk, the minute closes with the current temperature
  clock.setInterval(() => {
    devices.touchGateway('gw');
    db.prepare('INSERT INTO readings_raw(ts, sensor_id, temp_raw, temp, battery) VALUES (?,?,?,?,?)').run(clock.now(), s.id, temp, temp, 80);
    db.prepare('INSERT OR REPLACE INTO readings_1m(ts_min, sensor_id, avg, min, max, samples) VALUES (?,?,?,?,?,1)').run(clock.now(), s.id, temp, temp, temp);
    bus.emit('minute.closed', { tsMin: clock.now() });
  }, MIN);
  w.stop = () => { incidents.stop(); rules.stop(); notifier.stop(); };
  return w;
}
const temps = (w) => w.incidents.list({ type: 'temp_out_of_range' });

test('closed centre: hot all night 23:05 -> 08:31 opens nothing; the incident opens consecutive_min after 08:30', async () => {
  const w = world();
  await w.clock.advance(5 * MIN); // 23:05
  w.setTemp(30);
  await w.clock.advance(9 * 60 * MIN + 26 * MIN); // -> 08:31 next day
  expect(temps(w)).toHaveLength(0);
  expect(w.notifier.queue.pendingCount()).toBe(0);
  // 08:31 is only the 2nd open minute (08:30, 08:31) - the 23:05..08:29 minutes did not count
  await w.clock.advance(1 * MIN); // 08:32 = 3rd open minute
  expect(temps(w)).toHaveLength(1);
  expect(temps(w)[0].opened_at).toBe(bkk(21, 8, 32));
  w.stop();
});

test('closed centre at 02:00: hot readings open no incident and send no Telegram', async () => {
  const w = world({ at: bkk(21, 2, 0) });
  w.setTemp(31);
  await w.clock.advance(30 * MIN);
  expect(temps(w)).toHaveLength(0);
  expect(w.notifier.queue.pendingCount()).toBe(0);
  w.stop();
});

test('open centre: hot readings open an incident as before', async () => {
  const w = world({ at: bkk(20, 14, 0) });
  w.setTemp(30);
  await w.clock.advance(5 * MIN);
  expect(temps(w)).toHaveLength(1);
  w.stop();
});

test('an incident open at closing time: no reminder while closed, clears when back in range, reminds again once open', async () => {
  const w = world({ at: bkk(20, 22, 50) });
  w.db.prepare("UPDATE alert_rules SET repeat_max = 5, repeat_interval_min = 30 WHERE rule_key = 'temp_out_of_range'").run();
  w.setTemp(30);
  await w.clock.advance(5 * MIN); // 22:55: open incident
  expect(temps(w)).toHaveLength(1);
  const inc = temps(w)[0];
  await w.clock.advance(6 * 60 * MIN); // 04:55, hot all along
  const row = w.db.prepare('SELECT state, notify_count FROM incidents WHERE id = ?').get(inc.id);
  expect(row.state).toBe('open');
  expect(row.notify_count).toBe(1); // the first reminder would fall at ~23:23, after closing: none all night
  await w.clock.advance(4 * 60 * MIN); // 08:55, open again
  expect(w.db.prepare('SELECT notify_count FROM incidents WHERE id = ?').get(inc.id).notify_count).toBeGreaterThan(1);
  w.stop();
});

test('an incident open at closing time still auto-resolves when readings come back in range while closed', async () => {
  const w = world({ at: bkk(20, 22, 50) });
  w.setTemp(30);
  await w.clock.advance(5 * MIN);
  expect(temps(w)).toHaveLength(1);
  w.setTemp(24);
  await w.clock.advance(20 * MIN); // 23:15, closed
  expect(temps(w)[0].state).toBe('auto_resolved');
  w.stop();
});

test('a centre without opening hours keeps the 24 h behaviour: hot at 02:00 opens an incident', async () => {
  const w = world({ hours: [], at: bkk(21, 2, 0) });
  w.setTemp(30);
  await w.clock.advance(5 * MIN);
  expect(temps(w)).toHaveLength(1);
  w.stop();
});

test('a centre without opening hours keeps reminding at night (24 h behaviour for the reminder too)', async () => {
  const w = world({ hours: [], at: bkk(21, 1, 50) });
  w.db.prepare("UPDATE alert_rules SET repeat_max = 5, repeat_interval_min = 30 WHERE rule_key = 'temp_out_of_range'").run();
  w.setTemp(30);
  await w.clock.advance(5 * MIN); // 01:55: incident open at night
  expect(temps(w)).toHaveLength(1);
  const inc = temps(w)[0];
  await w.clock.advance(60 * MIN); // 02:55: no closing time, so the reminders keep going
  expect(w.db.prepare('SELECT notify_count FROM incidents WHERE id = ?').get(inc.id).notify_count).toBeGreaterThan(1);
  w.stop();
});
