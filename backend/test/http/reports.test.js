import { test, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createFakeClock } from '../../src/core/clock.js';
import { makeApp, seedUsers, loginCookie, addSensor, addRaw, addMinute } from './helpers.js';

const NOW = 1_800_000_000_000;
const HOUR = 3600_000;
let app, db, admin, staff, viewer, s1;

beforeEach(async () => {
  let users;
  ({ app, db, users } = makeApp({}, undefined, createFakeClock(NOW)));
  await seedUsers(users);
  admin = await loginCookie(app, 'admin');
  staff = await loginCookie(app, 'staff');
  viewer = await loginCookie(app, 'viewer');
  s1 = addSensor(db, { mac: 'aa', name: '=HYPERLINK("x")' });
  addRaw(db, s1, NOW - 1000, 24.5);
});

const url = (q = '') => `/api/reports/readings.csv?roomId=1&from=${NOW - HOUR}&to=${NOW}${q}`;

test('viewer may export CSV (200), anonymous gets 401', async () => {
  expect((await request(app).get(url())).status).toBe(401);
  const r = await request(app).get(url()).set('Cookie', viewer);
  expect(r.status).toBe(200);
  expect(r.headers['content-type']).toMatch(/text\/csv/);
});

test('staff exports CSV with headers, sanitised cells, filename and audit', async () => {
  const r = await request(app).get(url()).set('Cookie', staff);
  expect(r.status).toBe(200);
  expect(r.headers['content-type']).toMatch(/text\/csv/);
  // readable name (centre + Bangkok dates, พ.ศ.), UTF-8 filename* plus an ASCII fallback; never raw milliseconds
  const room = db.prepare('SELECT name FROM rooms WHERE id = 1').get().name;
  const wanted = `ประวัติ-${room}-2570-01-15_2570-01-15.csv`;
  expect(r.headers['content-disposition']).toBe(`attachment; filename="history-2570-01-15_2570-01-15.csv"; filename*=UTF-8''${encodeURIComponent(wanted)}`);
  expect(r.headers['content-disposition']).not.toMatch(/\d{10,}/);
  const lines = r.text.split('\r\n');
  // g5 P19: Thai headers; date and time in separate columns; the centre is named; no English / ids.
  // The date is ISO in the Gregorian year (2027-01-15): a spreadsheet turns it into a real date and shows it in the user's
  // locale (พ.ศ. on a Thai machine). A Buddhist year in ISO shape (2570-01-15) would be read as C.E. 2570.
  expect(lines[0]).toBe('﻿วันที่,เวลา,ศูนย์,เซนเซอร์,เฉลี่ย (°C),ต่ำสุด (°C),สูงสุด (°C)');
  expect(lines[1]).toMatch(/^2027-01-15,14:59:59,[^,]+,"'=HYPERLINK\(""x""\)",24\.5,24\.5,24\.5$/);
  expect(lines[1]).not.toMatch(/\+07:00|T14/);
  const a = db.prepare("SELECT detail FROM audit_log WHERE action = 'reports.export'").all();
  expect(a).toHaveLength(1);
  expect(JSON.parse(a[0].detail).rows).toBe(1);
});

test('g5 P19: the centre column carries the room name; minute buckets show HH:mm, raw rows keep their seconds', async () => {
  const room = db.prepare('SELECT name FROM rooms WHERE id = 1').get().name;
  const r = await request(app).get(url()).set('Cookie', staff);
  expect(r.text.split('\r\n')[1].split(',')[2]).toBe(room.includes(',') ? `"${room}"` : room);
  const raw = await request(app).get(url('&bucket=raw')).set('Cookie', staff);
  expect(raw.text.split('\r\n')[1]).toMatch(/^2027-01-15,14:59:59,/);
  addMinute(db, s1, NOW - 60_000, 24.5); // 14:59 Bangkok
  const minute = await request(app).get(url('&bucket=1m')).set('Cookie', staff);
  expect(minute.text.split('\r\n')[1]).toMatch(/^2027-01-15,14:59,/);
});

test('requires roomId or sensorIds; range limits are reused', async () => {
  expect((await request(app).get(`/api/reports/readings.csv?from=1&to=2`).set('Cookie', admin)).status).toBe(400);
  const big = await request(app).get(url(`&bucket=raw`).replace(`from=${NOW - HOUR}`, `from=${NOW - 25 * HOUR}`)).set('Cookie', admin);
  expect(big.status).toBe(400);
  expect(big.body.error).toBe('range_too_large_for_raw');
});

const DAY = 24 * HOUR;
const pdfUrl = (days) => `/api/reports/summary.pdf?roomId=1&from=${NOW - days * DAY}&to=${NOW}`;
const binary = (res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); };

test('summary.pdf: anonymous 401, viewer 200, 93 days 400, unknown room 404', async () => {
  expect((await request(app).get(pdfUrl(1))).status).toBe(401);
  const v = await request(app).get(pdfUrl(1)).set('Cookie', viewer).buffer(true).parse(binary);
  expect(v.status).toBe(200);
  expect(v.body.subarray(0, 4).toString()).toBe('%PDF');
  expect((await request(app).get(pdfUrl(93)).set('Cookie', staff)).status).toBe(400);
  expect((await request(app).get(pdfUrl(1).replace('roomId=1', 'roomId=999')).set('Cookie', staff)).status).toBe(404);
});

test('summary.pdf: staff gets a PDF and an audit entry', async () => {
  const r = await request(app).get(pdfUrl(92)).set('Cookie', staff).buffer(true).parse(binary);
  expect(r.status).toBe(200);
  expect(r.headers['content-type']).toMatch(/application\/pdf/);
  expect(r.headers['content-disposition']).toMatch(/attachment; filename="summary-1-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.pdf"; filename\*=UTF-8''/);
  expect(decodeURIComponent(r.headers['content-disposition'].split("filename*=UTF-8''")[1])).toMatch(/^สรุป-.+-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.pdf$/);
  expect(r.body.subarray(0, 4).toString()).toBe('%PDF');
  const a = db.prepare("SELECT detail FROM audit_log WHERE action = 'reports.export'").all();
  expect(a).toHaveLength(1);
  expect(JSON.parse(a[0].detail).kind).toBe('summary.pdf');
});

test('summary.pdf: a few minutes of data in 30 days reads <1% coverage (ข้อมูลไม่พอ), never 0%', async () => {
  for (let i = 1; i <= 3; i++) addMinute(db, s1, NOW - i * 60_000, 24.5);
  const r = await request(app).get(pdfUrl(30)).set('Cookie', staff).buffer(true).parse(binary);
  expect(r.status).toBe(200);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({ data: new Uint8Array(r.body), useSystemFonts: false }).promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map((it) => it.str).join('') + ' ';
  expect(text).toContain('<1%');
  expect(text).toContain('ข้อมูลไม่พอ');
  expect(text).not.toMatch(/ครบ 0%/);
});

test('g4b-fix summary.pdf: an incident of a never-reported sensor is titled "ยังไม่เคยส่งข้อมูล" (detail is read from the DB)', async () => {
  db.prepare('INSERT INTO incidents(type, target_kind, target_id, state, opened_at, detail) VALUES (?,?,?,?,?,?)')
    .run('sensor_offline', 'sensor', s1, 'open', NOW - 2 * HOUR, JSON.stringify({ neverReported: true, offlineSince: NOW - 3 * HOUR }));
  const r = await request(app).get(pdfUrl(1)).set('Cookie', staff).buffer(true).parse(binary);
  expect(r.status).toBe(200);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({ data: new Uint8Array(r.body), useSystemFonts: false }).promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map((it) => it.str).join('') + ' ';
  expect(text).toContain('เซนเซอร์ยังไม่เคยส่งข้อมูล');
  expect(text).not.toContain('เซนเซอร์หยุดส่งข้อมูล');
});

test('sensorIds outside the requested room are skipped', async () => {
  const other = addSensor(db, { mac: 'zz', roomId: null, state: 'unassigned', x: null, y: null });
  addRaw(db, other, NOW - 500, 30);
  const r = await request(app).get(url(`&sensorIds=${s1},${other}`)).set('Cookie', admin);
  expect(r.text.split('\r\n').filter(Boolean)).toHaveLength(2);
});

async function pdfText(r) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({ data: new Uint8Array(r.body), useSystemFonts: false }).promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map((it) => it.str).join('') + ' ';
  return text;
}

test('g3 summary.pdf: coverage counts only the hours the centre is open (full open day = 100%, night data ignored)', async () => {
  // Saturday 2026-11-07 (Asia/Bangkok), centre open Mon-Sat 08:30-23:00
  const bkk = (hh, mm = 0) => Date.UTC(2026, 10, 7, hh - 7, mm);
  db.prepare('DELETE FROM room_hours WHERE room_id = 1').run();
  for (let wd = 1; wd <= 6; wd++) db.prepare('INSERT INTO room_hours(room_id, weekday, open_time, close_time) VALUES (1, ?, ?, ?)').run(wd, '08:30', '23:00');
  db.transaction(() => {
    for (let m = bkk(8, 30); m < bkk(23); m += 60_000) addMinute(db, s1, m, 24);
    for (let m = bkk(1); m < bkk(3); m += 60_000) addMinute(db, s1, m, 40); // closed: must not count
  })();
  const r = await request(app).get(`/api/reports/summary.pdf?roomId=1&from=${bkk(0)}&to=${bkk(24)}`).set('Cookie', staff).buffer(true).parse(binary);
  expect(r.status).toBe(200);
  const text = await pdfText(r);
  expect(text).toContain('100%');
  expect(text).not.toContain('ข้อมูลไม่พอ');
});

test('g3 CSV: values=raw exports avg_raw, says so in the header, and leaves minutes without it out; default stays calibrated', async () => {
  const ins = db.prepare('INSERT INTO readings_1m(ts_min, sensor_id, avg, min, max, avg_humidity, samples, avg_raw) VALUES (?,?,?,?,?,50,2,?)');
  ins.run(NOW - 120_000, s1, 24, 23.9, 24.1, 24.5);
  ins.run(NOW - 60_000, s1, 25, 24.9, 25.1, null);
  const cal = await request(app).get(url('&bucket=1m')).set('Cookie', staff);
  const calLines = cal.text.split('\r\n').filter(Boolean);
  expect(calLines[0]).toBe('﻿วันที่,เวลา,ศูนย์,เซนเซอร์,เฉลี่ย (°C),ต่ำสุด (°C),สูงสุด (°C)'); // unchanged default
  expect(calLines).toHaveLength(3);
  const raw = await request(app).get(url('&bucket=1m&values=raw')).set('Cookie', staff);
  const lines = raw.text.split('\r\n').filter(Boolean);
  expect(lines[0]).toBe('﻿วันที่,เวลา,ศูนย์,เซนเซอร์,เฉลี่ยค่าดิบ (°C),ต่ำสุดค่าดิบ (°C),สูงสุดค่าดิบ (°C)');
  expect(lines).toHaveLength(2);
  expect(lines[1]).toMatch(/,24\.5,24\.4,24\.6$/);
  expect(decodeURIComponent(raw.headers['content-disposition'].split("filename*=UTF-8''")[1])).toMatch(/^ประวัติ-ค่าดิบ-/);
  const a = db.prepare("SELECT detail FROM audit_log WHERE action = 'reports.export' ORDER BY id DESC").get();
  expect(JSON.parse(a.detail).values).toBe('raw');
});
