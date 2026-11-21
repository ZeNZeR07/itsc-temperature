// Read-only export of one business day (Asia/Bangkok) for reference: sensor places, readings, hourly stats, events.
// Usage: node scripts/export-day.mjs 2026-11-19 [outDir]   → data-snapshots/2026-11-19/
// The DB keeps only the *current* sensor/AC positions (audit_log records which fields changed, not the values), so
// positions.csv is "as of export time"; changes made after the day are listed in README so you know if they differ.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const day = process.argv[2];
if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? '')) { console.error('usage: node scripts/export-day.mjs YYYY-MM-DD [outDir]'); process.exit(1); }
const out = path.resolve(process.argv[3] ?? path.join(root, 'data-snapshots', day));
const Database = createRequire(path.join(root, 'backend', 'package.json'))('better-sqlite3');
const db = new Database(path.join(root, 'backend', 'data', 'itsc.sqlite'), { readonly: true, fileMustExist: true });

const HOUR = 3_600_000;
const from = Date.parse(`${day}T00:00:00+07:00`);
const to = from + 24 * HOUR;
const exportedAt = Date.now();
const t = (ms) => (ms == null ? '' : new Date(ms).toLocaleString('sv-SE', { timeZone: 'Asia/Bangkok' }));
const hm = (ms) => t(ms).slice(11, 16);
const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
const cell = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
fs.mkdirSync(out, { recursive: true });
// BOM so Excel opens the Thai names correctly
const writeCsv = (name, header, rows) => fs.writeFileSync(path.join(out, name), '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n');

const sensors = db.prepare(`SELECT s.*, r.name AS room_name FROM sensors s LEFT JOIN rooms r ON r.id = s.room_id
  WHERE s.id IN (SELECT DISTINCT sensor_id FROM readings_raw WHERE ts >= ? AND ts < ?) ORDER BY s.id`).all(from, to);
const ids = sensors.map((s) => s.id);
const label = (s) => `${s.id} ${s.name ?? s.mac}`;

// 1. places (as of export) — sensors heard that day + every AC of their rooms
const rooms = db.prepare(`SELECT * FROM rooms WHERE id IN (${[...new Set(sensors.map((s) => s.room_id).filter(Boolean))].join(',') || 'NULL'})`).all();
const acs = rooms.length ? db.prepare(`SELECT a.*, r.name AS room_name FROM ac_units a JOIN rooms r ON r.id = a.room_id WHERE a.active = 1 AND a.room_id IN (${rooms.map((r) => r.id).join(',')}) ORDER BY a.room_id, a.code`).all() : [];
writeCsv('positions.csv', ['kind', 'id', 'mac_or_code', 'name', 'room', 'x_m', 'y_m', 'state', 'offset_c', 'note'], [
  ...sensors.map((s) => ['sensor', s.id, s.mac, s.name, s.room_name, s.x_m, s.y_m, s.deleted_at ? 'deleted' : s.state, s.offset_c,
    s.room_id ? '' : 'ตอน export ไม่ได้อยู่ในห้องใด']),
  ...acs.map((a) => ['ac', a.id, a.code, a.name, a.room_name, a.x_m, a.y_m, a.kind, '', a.kind === 'wall' ? `ติดผนัง สูง ${a.mount_height_m ?? ''} ม.` : '']),
]);

// 2. every reading of the day
const raw = db.prepare(`SELECT ts, sensor_id, temp_raw, temp, humidity, battery, rssi FROM readings_raw
  WHERE ts >= ? AND ts < ? AND sensor_id IN (${ids.join(',') || 'NULL'}) ORDER BY ts, sensor_id`).all(from, to);
const byId = new Map(sensors.map((s) => [s.id, s]));
writeCsv('readings.csv', ['time', 'sensor_id', 'sensor', 'temp_c', 'temp_raw_c', 'humidity_pct', 'battery_pct', 'rssi'],
  raw.map((r) => [t(r.ts), r.sensor_id, byId.get(r.sensor_id)?.name, r.temp, r.temp_raw, r.humidity, r.battery, r.rssi]));

// 3. hourly avg/min/max per sensor (from the 1-minute table)
const m1 = db.prepare(`SELECT ts_min, sensor_id, avg, min, max, avg_humidity FROM readings_1m
  WHERE ts_min >= ? AND ts_min < ? AND sensor_id IN (${ids.join(',') || 'NULL'}) ORDER BY ts_min`).all(from, to);
const hourly = new Map(); // `${sensor}|${hour}` → acc
for (const r of m1) {
  const h = Math.floor((r.ts_min - from) / HOUR);
  const k = `${r.sensor_id}|${h}`;
  const a = hourly.get(k) ?? { sensor: r.sensor_id, h, n: 0, sum: 0, min: Infinity, max: -Infinity, hum: 0, hn: 0 };
  a.n++; a.sum += r.avg; a.min = Math.min(a.min, r.min); a.max = Math.max(a.max, r.max);
  if (r.avg_humidity != null) { a.hum += r.avg_humidity; a.hn++; }
  hourly.set(k, a);
}
const hourRows = [...hourly.values()].sort((a, b) => a.h - b.h || a.sensor - b.sensor);
writeCsv('hourly.csv', ['hour', 'sensor_id', 'sensor', 'minutes_with_data', 'avg_c', 'min_c', 'max_c', 'avg_humidity_pct'],
  hourRows.map((a) => [`${String(a.h).padStart(2, '0')}:00`, a.sensor, byId.get(a.sensor)?.name, a.n, r2(a.sum / a.n), a.min, a.max, a.hn ? r2(a.hum / a.hn) : '']));

// 4. what people did to the sensors / gateways / ACs / calibration that day (explains jumps and gaps)
const evActions = "action LIKE 'devices.%' OR action LIKE 'calibration.%' OR action LIKE 'readings.%' OR action = 'settings.thresholds'";
const events = db.prepare(`SELECT at, action, detail FROM audit_log WHERE at >= ? AND at < ? AND (${evActions}) ORDER BY at, id`).all(from, to);
writeCsv('events.csv', ['time', 'action', 'detail'], events.map((e) => [t(e.at), e.action, e.detail]));
const placeChangesAfter = db.prepare(`SELECT at, action, detail FROM audit_log WHERE at >= ? AND (action IN ('devices.sensor.update', 'devices.ac.update') AND (detail LIKE '%x_m%' OR detail LIKE '%roomId%')) ORDER BY at`).all(to);

// 5. README: per-sensor summary + caveats
const stat = (id) => {
  const rs = raw.filter((r) => r.sensor_id === id);
  if (!rs.length) return null;
  let gap = 0, gapAt = null;
  for (let i = 1; i < rs.length; i++) if (rs[i].ts - rs[i - 1].ts > gap) { gap = rs[i].ts - rs[i - 1].ts; gapAt = rs[i - 1].ts; }
  const temps = rs.map((r) => r.temp);
  return {
    n: rs.length, first: rs[0].ts, last: rs[rs.length - 1].ts, avg: r2(temps.reduce((a, b) => a + b, 0) / temps.length),
    min: Math.min(...temps), max: Math.max(...temps), hum: r2(rs.reduce((a, r) => a + (r.humidity ?? 0), 0) / rs.length),
    batt: `${rs[0].battery ?? '-'}→${rs[rs.length - 1].battery ?? '-'}`, gapMin: Math.round(gap / 60000), gapAt,
  };
};
const lines = [
  `# ข้อมูลอ้างอิงวันที่ ${day} (เวลาไทย)`,
  '',
  `export เมื่อ ${t(exportedAt)} จาก \`backend/data/itsc.sqlite\` (อ่านอย่างเดียว) ด้วย \`node scripts/export-day.mjs ${day}\``,
  '',
  '## ไฟล์',
  '- `positions.csv`: ตำแหน่งเซนเซอร์และแอร์ **ณ เวลาที่ export** (ฐานข้อมูลไม่เก็บตำแหน่งย้อนหลัง)',
  '- `readings.csv`: ทุกค่าที่วัดได้ในวันนั้น (`temp_c` = ค่าที่ระบบใช้หลังชดเชย, `temp_raw_c` = ค่าดิบจากเซนเซอร์)',
  '- `hourly.csv`: ค่าเฉลี่ย/ต่ำสุด/สูงสุดรายชั่วโมงของแต่ละเซนเซอร์',
  '- `events.csv`: สิ่งที่ทำกับเซนเซอร์/gateway/แอร์/การสอบเทียบในวันนั้น ใช้อธิบายช่วงที่ค่ากระโดดหรือขาดหาย',
  '',
  '## สรุปรายเซนเซอร์',
  '| เซนเซอร์ | MAC | ห้อง / ตำแหน่ง (x, y ม.) ตอน export | จำนวนค่า | ช่วงเวลา | เฉลี่ย | ต่ำสุด–สูงสุด | ความชื้นเฉลี่ย | แบต | ขาดนานสุด |',
  '|---|---|---|---|---|---|---|---|---|---|',
  ...sensors.map((s) => {
    const st = stat(s.id);
    const place = s.room_id ? `${s.room_name} (${s.x_m ?? '-'}, ${s.y_m ?? '-'})` : 'ไม่ได้อยู่ในห้อง';
    return `| ${label(s)} | ${s.mac} | ${place} | ${st.n} | ${hm(st.first)}–${hm(st.last)} | ${st.avg} °C | ${st.min}–${st.max} °C | ${st.hum}% | ${st.batt} | ${st.gapMin} นาที (หลัง ${hm(st.gapAt)}) |`;
  }),
  '',
  '## แอร์ (ตำแหน่ง ณ เวลา export)',
  '| แอร์ | ห้อง | x, y (ม.) | ชนิด |',
  '|---|---|---|---|',
  ...acs.map((a) => `| ${a.code} | ${a.room_name} | ${a.x_m}, ${a.y_m} | ${a.kind ?? ''} |`),
  '',
  `## เหตุการณ์ที่มีผลกับข้อมูล: ${events.length} รายการ (ดู \`events.csv\`)`,
  ...Object.entries(events.reduce((a, e) => ({ ...a, [e.action]: (a[e.action] ?? 0) + 1 }), {})).map(([k, v]) => `- ${k}: ${v}`),
  '',
  placeChangesAfter.length
    ? `> ⚠ หลังจบวันมีการแก้ตำแหน่ง/ห้องอีก ${placeChangesAfter.length} ครั้ง (ล่าสุด ${t(placeChangesAfter.at(-1).at)}) ของ ${[...new Set(placeChangesAfter.map((c) => { const d = JSON.parse(c.detail); return `${c.action === 'devices.ac.update' ? 'แอร์' : 'เซนเซอร์'} ${d.id}`; }))].join(', ')} → ตำแหน่งของตัวนี้ใน positions.csv อาจไม่ใช่ตำแหน่งตอนสิ้นวัน ส่วนตัวอื่นเป็นตำแหน่งตอนสิ้นวัน`
    : '> ไม่มีการแก้ตำแหน่ง/ห้องหลังจบวัน → ตำแหน่งใน positions.csv คือตำแหน่งตอนสิ้นวัน',
  '',
];
fs.writeFileSync(path.join(out, 'README.md'), lines.join('\n'));
console.log(`wrote ${out}: ${sensors.length} sensors, ${raw.length} readings, ${hourRows.length} hourly rows, ${events.length} events, ${placeChangesAfter.length} place changes after the day`);
