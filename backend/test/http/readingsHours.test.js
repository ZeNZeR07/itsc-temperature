import { test, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createFakeClock } from '../../src/core/clock.js';
import { makeApp, seedUsers, loginCookie, addSensor, addMinute } from './helpers.js';

const MIN = 60_000;
const HOUR = 3600_000;
const DAY = 24 * HOUR;
// 2026-11-07 is a Saturday, 2026-11-08 a Sunday (Asia/Bangkok = UTC+7)
const bkk = (day, hh, mm = 0) => Date.UTC(2026, 10, day, hh - 7, mm);
let app, db, cookie, s1, s2, clock;

// independent oracle: Mon-Sat 08:30-23:00, Sun 08:30-18:00
function isOpen(ms) {
  const d = new Date(ms + 7 * HOUR);
  const md = d.getUTCHours() * 60 + d.getUTCMinutes();
  return md >= 510 && md < (d.getUTCDay() === 0 ? 1080 : 1380);
}
const fill = (sid, from, to, { skip, avg = 24, whenClosed } = {}) => {
  db.transaction(() => {
    for (let m = from; m < to; m += MIN) {
      if (skip && m >= skip[0] && m < skip[1]) continue;
      if (isOpen(m)) addMinute(db, sid, m, avg);
      else if (whenClosed !== undefined) addMinute(db, sid, m, whenClosed);
    }
  })();
};

async function boot(nowMs, { hours = true } = {}) {
  clock = createFakeClock(nowMs);
  let users;
  ({ app, db, users } = makeApp({}, undefined, clock));
  await seedUsers(users);
  cookie = await loginCookie(app, 'viewer');
  s1 = addSensor(db, { mac: 'aa' });
  s2 = addSensor(db, { mac: 'bb', x: 9 });
  db.prepare('DELETE FROM room_hours WHERE room_id = 1').run(); // the seeded demo centre has its own hours
  if (hours) {
    const ins = db.prepare('INSERT INTO room_hours(room_id, weekday, open_time, close_time) VALUES (1, ?, ?, ?)');
    for (let wd = 1; wd <= 6; wd++) ins.run(wd, '08:30', '23:00');
    ins.run(7, '08:30', '18:00');
  }
}
const get = (url) => request(app).get(url).set('Cookie', cookie);

beforeEach(() => {});

test('summary: a room open 08:30-23:00 with data every open minute is 100% covered, not ~60%', async () => {
  const now = bkk(7, 23, 30); // Saturday evening, closed
  await boot(now);
  for (const s of [s1, s2]) fill(s, now - DAY, now);
  const r = (await get('/api/dashboard/summary?roomId=1')).body;
  expect(r.coveragePct24h).toBe(100);
  expect(r.enoughData).toBe(true);
  expect(r.inRangePct24h).toBe(100);
});

test('summary: Sunday 08:30-18:00 full day is 100%', async () => {
  const now = bkk(8, 18, 0);
  await boot(now);
  for (const s of [s1, s2]) fill(s, now - DAY, now);
  const r = (await get('/api/dashboard/summary?roomId=1')).body;
  expect(r.coveragePct24h).toBe(100);
  expect(r.enoughData).toBe(true);
});

test('summary: 30 missing minutes while open lowers coverage; night data outside the hours does not count', async () => {
  const now = bkk(7, 23, 30);
  await boot(now);
  fill(s1, now - DAY, now, { skip: [bkk(7, 12), bkk(7, 12, 30)], whenClosed: 40 }); // night values 40 °C would break the % if counted
  fill(s2, now - DAY, now, { whenClosed: 40 });
  const r = (await get('/api/dashboard/summary?roomId=1')).body;
  // expected per sensor: Sat 08:30-23:00 = 870 min; s1 has 840, s2 870
  expect(r.coveragePct24h).toBeCloseTo(((840 + 870) / (2 * 870)) * 100, 1);
  expect(r.inRangePct24h).toBe(100); // the 40 °C night readings are ignored
});

test('summary: only night data counts for nothing', async () => {
  const now = bkk(7, 23, 30);
  await boot(now);
  for (let m = bkk(7, 1); m < bkk(7, 4); m += MIN) addMinute(db, s1, m, 24);
  const r = (await get('/api/dashboard/summary?roomId=1')).body;
  expect(r.coveragePct24h).toBe(0);
  expect(r.inRangePct24h).toBeNull();
  expect(r.enoughData).toBe(false);
});

test('week: full open hours for 7 days is 100% and not incomplete', async () => {
  const now = bkk(8, 18, 30);
  await boot(now);
  for (const s of [s1, s2]) fill(s, now - 7 * DAY, now);
  const r = (await get('/api/dashboard/week?roomId=1')).body;
  expect(r.coveragePct).toBe(100);
  expect(r.incomplete).toBe(false);
  expect(r.enoughData).toBe(true);
});

test('a room without opening hours keeps the 24 h basis', async () => {
  const now = bkk(7, 23, 30);
  await boot(now, { hours: false });
  fill(s1, now - DAY, now, { whenClosed: 24 }); // every minute of the 24 h
  const r = (await get('/api/dashboard/summary?roomId=1')).body;
  expect(r.coveragePct24h).toBe(50); // s1 full, s2 empty
});

test('coverage uses the configured business timezone (same as the rules engine), not the default one', async () => {
  const now = bkk(7, 23, 30);
  clock = createFakeClock(now);
  let users;
  ({ app, db, users } = makeApp({ timezone: 'Asia/Tokyo' }, undefined, clock)); // UTC+9: 08:00-10:00 local = 06:00-08:00 Bangkok
  await seedUsers(users);
  cookie = await loginCookie(app, 'viewer');
  s1 = addSensor(db, { mac: 'aa' });
  db.prepare('DELETE FROM room_hours WHERE room_id = 1').run();
  const ins = db.prepare('INSERT INTO room_hours(room_id, weekday, open_time, close_time) VALUES (1, ?, ?, ?)');
  for (let wd = 1; wd <= 7; wd++) ins.run(wd, '08:00', '10:00');
  // data every minute only while the centre is open in Tokyo: 08:00-10:00 Tokyo on 2026-11-07 = 2026-11-06 23:00 UTC .. 01:00 UTC
  const open = Date.UTC(2026, 10, 6, 23, 0);
  for (let m = open; m < open + 2 * HOUR; m += MIN) addMinute(db, s1, m, 24);
  const r = (await get('/api/dashboard/summary?roomId=1')).body;
  expect(r.coveragePct24h).toBe(100);
});

test('closedAllPeriod: a centre closed for the whole 24 h / 7 days says so instead of "no data"', async () => {
  const now = bkk(9, 9, 0); // Monday 09:00, the centre is open on Wednesday only
  clock = createFakeClock(now);
  let users;
  ({ app, db, users } = makeApp({}, undefined, clock));
  await seedUsers(users);
  cookie = await loginCookie(app, 'viewer');
  s1 = addSensor(db, { mac: 'aa' });
  db.prepare('DELETE FROM room_hours WHERE room_id = 1').run();
  db.prepare("INSERT INTO room_hours(room_id, weekday, open_time, close_time) VALUES (1, 3, '08:30', '12:00')").run(); // Wednesday only
  // Monday 09:00: the last 24 h (Sun 09:00 → Mon 09:00) has no open minute; the last 7 days include last Wednesday
  for (let m = now - DAY; m < now; m += MIN) addMinute(db, s1, m, 24);
  const s = (await get('/api/dashboard/summary?roomId=1')).body;
  expect(s.closedAllPeriod).toBe(true);
  expect(s.inRangePct24h).toBeNull();
  const w = (await get('/api/dashboard/week?roomId=1')).body;
  expect(w.closedAllPeriod).toBe(false);
  // an open centre is never "closed all period"
  await boot(bkk(7, 23, 30));
  expect((await get('/api/dashboard/summary?roomId=1')).body.closedAllPeriod).toBe(false);
});
