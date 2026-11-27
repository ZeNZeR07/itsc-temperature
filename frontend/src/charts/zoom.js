// Pure helpers shared by every zoomable time chart (no React here, so they are easy to test).
import { formatDate, formatDateTime, formatTime } from '../lib/format.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const BANGKOK_OFFSET = 7 * HOUR; // Asia/Bangkok has no DST: round ticks are round in UTC+7

export const MIN_SPAN_MS = 5 * MIN;

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

// The zoom window the user asked for → a valid one: ordered, at least 5 minutes wide (grown around the middle), inside the data
// (shifted, never shrunk). null = "not zoomed": the request covers everything, or the data is too short to zoom at all.
export function clampDomain(wanted, full) {
  if (!Array.isArray(wanted) || !Array.isArray(full) || !wanted.every(finite) || !full.every(finite)) return null;
  const [f0, f1] = full;
  if (f1 - f0 < MIN_SPAN_MS) return null;
  // a selection dragged past the data is cut at the edge; one that is too short is grown around its middle (and shifted back inside)
  // whole milliseconds: a mouse drag gives fractions, and the API takes integer from/to only (else 400 = no finer data)
  let a = Math.round(Math.max(Math.min(wanted[0], wanted[1]), f0));
  let b = Math.round(Math.min(Math.max(wanted[0], wanted[1]), f1));
  if (a <= f0 && b >= f1) return null;
  if (b - a < MIN_SPAN_MS) {
    const mid = (a + b) / 2;
    a = Math.round(mid - MIN_SPAN_MS / 2);
    b = a + MIN_SPAN_MS;
    if (a < f0) { b += f0 - a; a = f0; }
    if (b > f1) { a -= b - f1; b = f1; }
  }
  return [a, b];
}

// Same rule as GET /api/readings/history bucket=auto (backend readings/repo.js): raw ≤ 6 h, 1 minute ≤ 7 days, else 1 hour.
export function bucketForSpan(spanMs) {
  if (spanMs <= 6 * HOUR) return 'raw';
  if (spanMs <= 7 * DAY) return '1m';
  return '1h';
}

const COARSENESS = { raw: 0, '1m': 1, '1h': 2 };

// The bucket to ask for when zoomed to `spanMs`, or null when the data already on screen (`loadedBucket`) is as fine as that.
export function finerBucket(spanMs, loadedBucket) {
  if (!(loadedBucket in COARSENESS)) return null;
  const want = bucketForSpan(spanMs);
  return COARSENESS[want] < COARSENESS[loadedBucket] ? want : null;
}

// '3 พ.ย. 2569 14:05 – 15:30' (the date is written once when both ends are on the same day).
export function formatSpanText(from, to) {
  if (formatDate(from) === formatDate(to)) return `${formatDateTime(from)} – ${formatTime(to)}`;
  return `${formatDateTime(from)} – ${formatDateTime(to)}`;
}

const TICK_STEPS = [MIN, 2 * MIN, 5 * MIN, 10 * MIN, 15 * MIN, 30 * MIN, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 14 * DAY];

// Tick positions (epoch ms) on round Bangkok times, at most `max` of them.
export function timeTicks(from, to, max = 6) {
  if (!(to > from)) return [];
  const step = TICK_STEPS.find((s) => (to - from) / s <= max) ?? TICK_STEPS[TICK_STEPS.length - 1];
  const out = [];
  for (let t = Math.ceil((from + BANGKOK_OFFSET) / step) * step - BANGKOK_OFFSET; t <= to; t += step) out.push(t);
  return out;
}

// Text anchor of a time-axis label: a label centred on a tick near the left/right edge runs into the Y axis labels or off
// the chart (seen on phones with a "26 พ.ย. 00:00" tick at the left edge), so those labels grow inwards instead.
//   frac = share of the view width counted as "near the edge"
export function tickAnchor(t, from, to, frac) {
  if (!(to > from) || !(frac > 0)) return 'middle';
  const pad = (to - from) * frac;
  if (t - from < pad) return 'start';
  if (to - t < pad) return 'end';
  return 'middle';
}

// Smallest and largest `ts` of chart rows → the full domain, or null with fewer than two distinct times.
export function rowsExtent(rows) {
  if (!rows?.length) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of rows) {
    if (r.ts < lo) lo = r.ts;
    if (r.ts > hi) hi = r.ts;
  }
  return hi > lo ? [lo, hi] : null;
}

// Incident marks on the time axis: marks less than `thresholdPx` apart (measured from the first mark of a group) become one
// cluster, so none hides behind another. Marks outside the view are dropped.
//   → [{ key (id of the first), items: [mark…], pct (0–100, mean position in the view) }] in time order
export function clusterMarks(marks, view, widthPx, thresholdPx = 12) {
  if (!view || !marks?.length) return [];
  const span = view[1] - view[0];
  if (!(span > 0)) return [];
  const pctOf = (ts) => ((ts - view[0]) / span) * 100;
  const pxOf = (ts) => (pctOf(ts) / 100) * (widthPx || 1);
  const inView = marks.filter((m) => m.at >= view[0] && m.at <= view[1]).sort((a, b) => a.at - b.at || a.id - b.id);
  const out = [];
  for (const m of inView) {
    const last = out[out.length - 1];
    if (last && pxOf(m.at) - pxOf(last.items[0].at) < thresholdPx) last.items.push(m);
    else out.push({ key: m.id, items: [m] });
  }
  return out.map((c) => ({ ...c, pct: c.items.reduce((sum, m) => sum + pctOf(m.at), 0) / c.items.length }));
}
