import { createReadingsRepo } from '../readings/repo.js';
import { zonedParts, startOfBusinessDay } from '../../core/time.js';
import { typeTitle, formatDurationTh, formatThaiDateTh, tempDirection } from '../../../../shared/incidentText.js';
import { coveragePctText } from '../../../../shared/coverage.js';
import { effectiveBaseUrl } from './baseUrl.js';
import { chatsOf, destinationsFor } from './routing.js';

// Daily summary (g7-telegram-wording part 3): one Telegram message a day with what happened in every centre.
// Settings (all in the settings table; nothing set = off): telegram_summary_enabled (default OFF), telegram_summary_time ('23:05',
// Asia/Bangkok), telegram_summary_to (main / admin / both) and telegram_summary_last_day (the day already sent: survives a restart).
export const SUMMARY_DEFAULTS = { enabled: false, time: '23:05', to: 'main' };

const MIN = 60000;
const DAY = 24 * 60 * MIN;
const CHECK_EVERY_MS = 30_000;
// A summary is only sent while its time is fresh: a server that was off at 23:05 does not send it next morning (the day is over).
export const LATE_LIMIT_MS = 30 * MIN;
const FULL_COVERAGE_PCT = 95; // a sensor below this share of its opening hours is listed
const DEFAULT_BATTERY_BELOW = 15;

const hhmmToMin = (s) => { const m = /^(\d{2}):(\d{2})$/.exec(s ?? ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const bullet = (t) => `• ${t}`;

export function createDailySummary({ db, clock, settings, config, queue, sender, incidents, logger }) {
  const timezone = config.timezone ?? 'Asia/Bangkok';
  const readings = createReadingsRepo({ db, settings, clock, timezone });
  const q = {
    rooms: db.prepare('SELECT id, name FROM rooms WHERE archived_at IS NULL ORDER BY id'),
    hours: db.prepare('SELECT weekday, open_time, close_time FROM room_hours WHERE room_id = ? ORDER BY weekday'),
    sensors: db.prepare("SELECT id, name FROM sensors WHERE room_id = ? AND state = 'active' AND deleted_at IS NULL ORDER BY COALESCE(added_at, 0), id"),
    battery: db.prepare('SELECT battery FROM readings_raw WHERE sensor_id = ? AND battery IS NOT NULL ORDER BY ts DESC LIMIT 1'),
    rule: db.prepare('SELECT params FROM alert_rules WHERE rule_key = ?'),
    peak: db.prepare('SELECT MAX(avg) AS max, MIN(avg) AS min FROM readings_1m WHERE sensor_id = ? AND ts_min >= ? AND ts_min <= ?'),
  };
  let timer = null;

  const cfg = () => ({
    enabled: settings.get('telegram_summary_enabled') ?? SUMMARY_DEFAULTS.enabled,
    time: settings.get('telegram_summary_time') ?? SUMMARY_DEFAULTS.time,
    to: settings.get('telegram_summary_to') ?? SUMMARY_DEFAULTS.to,
  });
  const ymd = (ms) => { const p = zonedParts(ms, timezone); return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`; };
  const batteryBelow = () => {
    const r = q.rule.get('low_battery');
    const v = r ? JSON.parse(r.params).below_pct : undefined;
    return Number.isFinite(v) ? v : DEFAULT_BATTERY_BELOW;
  };

  // How long a gateway was down inside [from, to): from the start of the outage (detail.offlineSince) to when it came back.
  function gatewayDowntime(from, to) {
    const rows = incidents.list({ type: 'gateway_offline', limit: 200 })
      .filter((i) => (i.closed_at ?? to) >= from && i.opened_at < to);
    let ms = 0;
    for (const i of rows) {
      const start = Math.max(i.detail?.offlineSince ?? i.opened_at, from);
      const end = Math.min(i.detail?.onlineAt ?? i.closed_at ?? to, to);
      if (end > start) ms += end - start;
    }
    return { count: rows.filter((i) => i.opened_at >= from).length, minutes: Math.round(ms / MIN) };
  }

  // The heading of an incident. An old temperature incident that never stored its side (and whose value no longer tells, the limits
  // having changed) is placed by what its sensor measured, then by the nearer limit — so "นอกเกณฑ์" is never a third, separate heading.
  function headingOf(i) {
    if (i.type !== 'temp_out_of_range') return typeTitle(i.type, i.detail);
    const lo = settings.get('temp_min');
    const hi = settings.get('temp_max');
    let dir = tempDirection(i, { min: lo, max: hi });
    if (!dir && i.target_kind === 'sensor') {
      const p = q.peak.get(i.target_id, Math.floor(i.opened_at / MIN) * MIN, i.closed_at ?? clock.now());
      if (p?.max != null) dir = p.max > hi ? 'high' : p.min < lo ? 'low' : null;
    }
    if (!dir && Number.isFinite(i.trigger_value) && Number.isFinite(lo) && Number.isFinite(hi)) dir = i.trigger_value >= (lo + hi) / 2 ? 'high' : 'low';
    return typeTitle(i.type, { ...(i.detail ?? {}), ...(dir ? { direction: dir } : {}) });
  }

  // The figures of one centre for [from, to].
  function roomFigures(room, from, to, dayIncidents) {
    const hours = q.hours.all(room.id);
    const tMin = settings.get('temp_min');
    const tMax = settings.get('temp_max');
    const below = batteryBelow();
    const sensors = q.sensors.all(room.id);
    let n = 0;
    let expected = 0;
    const outOfRange = [];
    const gaps = [];
    const lowBattery = [];
    for (const s of sensors) {
      const c = readings.coverage({ sensorId: s.id, hours, from, to, lo: tMin, hi: tMax });
      n += c.n;
      expected += c.expected;
      const out = c.n - c.ok;
      if (out > 0) outOfRange.push({ name: s.name, minutes: out });
      if (c.expected > 0) {
        const pct = Math.min(100, (c.n / c.expected) * 100);
        if (pct < FULL_COVERAGE_PCT) gaps.push({ name: s.name, pct, none: c.n === 0 });
      }
      const b = q.battery.get(s.id)?.battery;
      if (typeof b === 'number' && b < below) lowBattery.push({ name: s.name, pct: Math.round(b) });
    }
    const byType = new Map();
    for (const i of dayIncidents) { const h = headingOf(i); byType.set(h, (byType.get(h) ?? 0) + 1); }
    return {
      room, n, expected, coverage: expected > 0 ? Math.min(100, (n / expected) * 100) : null,
      incidents: dayIncidents.length, byType, outOfRange, gaps, lowBattery,
      quiet: dayIncidents.length === 0 && outOfRange.length === 0 && gaps.length === 0 && lowBattery.length === 0,
    };
  }

  // The text of the summary of the business day containing `at` (up to `at`).
  function build(at) {
    const from = startOfBusinessDay(at);
    const dayEnd = from + DAY;
    const to = Math.min(at, dayEnd - 1);
    const dayIncidents = incidents.list({ from, to: dayEnd, limit: 200 });
    const rooms = q.rooms.all().map((r) => roomFigures(r, from, to, dayIncidents.filter((i) => i.target?.roomId === r.id)));
    const gateway = gatewayDowntime(from, dayEnd);
    const n = rooms.reduce((a, r) => a + r.n, 0);
    const expected = rooms.reduce((a, r) => a + r.expected, 0);
    const overall = expected > 0 ? Math.min(100, (n / expected) * 100) : null;
    const coverageLine = (pct) => (pct === null ? 'ศูนย์ปิดทั้งวัน' : `ข้อมูลครบ ${coveragePctText(pct)}`);
    // nothing happened anywhere: one short line instead of a list of empty sections
    if (rooms.every((r) => r.quiet) && dayIncidents.length === 0 && gateway.minutes === 0) return `📊 วันนี้ไม่มีเหตุการณ์ · ${coverageLine(overall)}`;

    const lines = [`📊 สรุปประจำวัน ${formatThaiDateTh(from, timezone)}`];
    for (const r of rooms) {
      lines.push('', `ศูนย์: ${r.room.name}`);
      if (r.quiet) { lines.push(`ไม่มีเหตุการณ์ · ${coverageLine(r.coverage)}`); continue; }
      lines.push(`เหตุการณ์วันนี้: ${r.incidents} เรื่อง`);
      for (const [title, c] of r.byType) lines.push(bullet(`${title} ${c} เรื่อง`));
      if (r.outOfRange.length) {
        lines.push('เวลาที่อุณหภูมิอยู่นอกเกณฑ์ (ช่วงเปิดศูนย์):');
        for (const o of r.outOfRange) lines.push(bullet(`${o.name}: ${formatDurationTh(o.minutes * 60)}`));
      }
      if (r.gaps.length) {
        lines.push('เซนเซอร์ที่ไม่ส่งข้อมูลครบช่วงเปิดศูนย์:');
        for (const g of r.gaps) lines.push(bullet(g.none ? `${g.name}: ไม่ส่งข้อมูลเลย` : `${g.name}: ครบ ${coveragePctText(g.pct)}`));
      }
      if (r.lowBattery.length) {
        lines.push('แบตเตอรี่ต่ำ:');
        for (const b of r.lowBattery) lines.push(bullet(`${b.name}: ${b.pct}%`));
      }
      lines.push(coverageLine(r.coverage));
    }
    if (gateway.count > 0 || gateway.minutes > 0) lines.push('', `Gateway ขาดการเชื่อมต่อ: ${gateway.count} ครั้ง รวม ${formatDurationTh(gateway.minutes * 60) ?? '0 วินาที'}`);
    const base = String(effectiveBaseUrl(settings, config)).replace(/\/$/, '');
    lines.push('', `ดูเหตุการณ์ของวันนี้: ${base}/incidents?state=all&from=${from}&to=${dayEnd - 1}`);
    return lines.join('\n');
  }

  // Scheduled run: once per day, only while the time is fresh. The day is remembered BEFORE queueing, so a crash or a restart
  // in between can never send it twice.
  function tick() {
    const c = cfg();
    if (c.enabled !== true) return;
    const now = clock.now();
    const today = ymd(now);
    if (settings.get('telegram_summary_last_day') === today) return;
    const at = hhmmToMin(c.time);
    if (at === null) return;
    const scheduled = startOfBusinessDay(now) + at * MIN;
    if (now < scheduled || now - scheduled > LATE_LIMIT_MS) return;
    settings.set('telegram_summary_last_day', today);
    try {
      const text = build(now);
      for (const dest of destinationsFor(c.to, chatsOf(settings))) queue.enqueue(null, text, dest);
    } catch (err) {
      logger?.error({ err: err?.message }, 'daily summary failed');
    }
  }

  return {
    build,
    tick,
    start() {
      if (timer === null) timer = clock.setInterval(tick, CHECK_EVERY_MS);
    },
    stop() {
      if (timer !== null) clock.clearInterval(timer);
      timer = null;
    },
    // "ส่งสรุปของวันนี้ตอนนี้ (ทดสอบ)": right away, to the chosen group(s); does not count as the day's scheduled summary.
    async sendNow() {
      const text = build(clock.now());
      const dests = destinationsFor(cfg().to, chatsOf(settings));
      let sent = 0;
      let error = null;
      for (const dest of dests) {
        const r = await sender.sendText(text, dest);
        if (r.ok) sent += 1; else error ??= r.error;
      }
      return error ? { ok: false, error, sent, text } : { ok: true, sent, text };
    },
  };
}
