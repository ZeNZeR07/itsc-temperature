import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDateTime, formatDayTime, formatRange, formatTemp, formatTime } from '../lib/format.js';
import { closedSpans } from '../lib/openHours.js';
import { MIN_SPAN_MS, clusterMarks, formatSpanText, rowsExtent, tickAnchor, timeTicks } from './zoom.js';
import { btnRow } from '../components/buttons.js';

// One look for every time-series temperature chart (dashboard, history, sensor, incident, calibration):
// drag to zoom (mouse) · slider under the chart (phone / keyboard) · "รีเซ็ตซูม" · allowed-range band · closed hours · incident marks.
// The page owns the zoom state (useChartZoom) so it can fetch finer data for the zoomed span (useFinerData).

const Y_WIDTH = 60; // the Y axis width and the margins are fixed so the HTML layers below can sit exactly over the plot
const MARGIN = { top: 8, right: 16, bottom: 0, left: 0 };
const X_AXIS_HEIGHT = 28;
const MIN = 60_000;
const DAY = 24 * 3600_000;
const MIN_DRAG_PX = 6;
const MARK_GAP_PX = 12; // incident marks closer than this merge into one

const BAND_FILL = '#16a34a';
const CLOSED_FILL = '#64748b';
const MARK_COLOR = '#dc2626';

function useNarrow() {
  const query = '(max-width: 639px)';
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia(query);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener?.('change', on);
    on();
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return narrow;
}

// Rows inside the window plus the nearest row on each side, so lines still run to the edges.
function rowsInView(rows, view) {
  if (!view) return rows;
  const [a, b] = view;
  let first = rows.findIndex((r) => r.ts >= a);
  if (first === -1) return [];
  let last = rows.length - 1;
  while (last > first && rows[last].ts > b) last -= 1;
  if (first > 0) first -= 1;
  if (last < rows.length - 1 && rows[last].ts < b) last += 1;
  return rows.slice(first, last + 1);
}

// Zoomed in (or `tight`): the Y axis follows the values that are visible, so a 0.x °C difference stays readable.
function tightYDomain(rows, lines, view) {
  let lo = Infinity;
  let hi = -Infinity;
  const scan = (list) => {
    for (const r of list) {
      for (const l of lines) {
        const v = r[l.key];
        if (typeof v === 'number' && Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
      }
    }
  };
  scan(view ? rows.filter((r) => r.ts >= view[0] && r.ts <= view[1]) : rows);
  if (lo === Infinity) scan(rows);
  if (lo === Infinity) return ['auto', 'auto'];
  const pad = Math.max((hi - lo) * 0.1, 0.25);
  return [Math.floor((lo - pad) * 10) / 10, Math.ceil((hi + pad) * 10) / 10];
}

function usePlotWidth(ref) {
  const [w, setW] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => { const width = el.getBoundingClientRect().width; if (width > 0) setW(width); };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

function Swatch({ className = '', style }) {
  return <span aria-hidden="true" className={`inline-block h-3 w-4 rounded-sm ${className}`} style={style} />;
}

// One mark on the time axis: a single incident, or several that sit within a few pixels of each other (cluster, with a count).
// The popover opens on hover / focus / tap and stays open while the focus is anywhere inside the mark (so Tab reaches its links).
function IncidentMark({ cluster, open, pinned, onOpen, onClose, onTogglePin }) {
  const { items, pct } = cluster;
  const many = items.length > 1;
  const alignRight = pct > 55;
  const one = items[0];
  const label = many ? `เหตุการณ์ ${items.length} รายการ` : `เหตุการณ์: ${one.title}${one.sensorName ? ` (${one.sensorName})` : ''}`;
  return (
    <span
      data-chart-mark
      className="pointer-events-auto absolute bottom-0 -translate-x-1/2"
      style={{ left: `${pct}%` }}
      onMouseEnter={onOpen}
      onMouseLeave={() => !pinned && onClose()}
      onBlur={(e) => { if (!pinned && !e.currentTarget.contains(e.relatedTarget)) onClose(); }}
    >
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={onTogglePin}
        onFocus={onOpen}
        className="relative block h-5 w-5 -mb-px focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded-sm"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true" className="h-5 w-5">
          <path d="M10 3 L18 17 L2 17 Z" fill={MARK_COLOR} stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
        {many && <span aria-hidden="true" className="absolute -right-2 -top-2 min-w-[1rem] rounded-full bg-slate-800 px-1 text-[10px] font-medium leading-4 text-white">{items.length}</span>}
      </button>
      {open && (
        <span
          data-testid="incident-popover"
          className={`absolute bottom-full z-20 mb-1 block max-h-56 w-60 space-y-2 overflow-y-auto rounded-md border border-slate-200 bg-white p-2 text-left text-xs shadow-lg ${alignRight ? 'right-0' : 'left-0'}`}
        >
          {items.map((m) => (
            <span key={m.id} className="block">
              <span className="block font-medium text-slate-900">{m.title}</span>
              {m.sensorName && <span className="block text-slate-700">{m.sensorName}</span>}
              <span className="block text-slate-500">{formatDateTime(m.at)}</span>
              <Link to={`/incidents/${m.id}`} className="mt-0.5 inline-block text-sky-700 underline">ดูเหตุการณ์</Link>
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

// Two sliders (start / end of the window): finger-sized thumbs, also reachable with the keyboard. Hidden on a wide screen until zoomed or until one has keyboard focus.
function RangeSliders({ full, view, zoomed, onChange }) {
  const steps = Math.max(1, Math.floor((full[1] - full[0]) / MIN));
  const minSteps = Math.ceil(MIN_SPAN_MS / MIN);
  const toStep = (ms) => Math.min(steps, Math.max(0, Math.round((ms - full[0]) / MIN)));
  const s0 = toStep(view[0]);
  const s1 = toStep(view[1]);
  const at = (step) => (step >= steps ? full[1] : full[0] + step * MIN);
  return (
    <div data-testid="zoom-sliders" className={`space-y-1 ${zoomed ? '' : 'md:sr-only md:focus-within:not-sr-only'}`}>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <span className="w-20 shrink-0">เริ่มต้น</span>
        <input
          type="range"
          className="zoom-range"
          aria-label="เริ่มต้นช่วงที่ดู"
          aria-valuetext={formatDateTime(view[0])}
          min={0}
          max={steps}
          step={1}
          value={s0}
          onChange={(e) => onChange(at(Math.min(Number(e.target.value), s1 - minSteps)), view[1])}
        />
        <span className="w-28 shrink-0 text-xs text-slate-500">{formatDayTime(view[0])}</span>
      </label>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <span className="w-20 shrink-0">สิ้นสุด</span>
        <input
          type="range"
          className="zoom-range"
          aria-label="สิ้นสุดช่วงที่ดู"
          aria-valuetext={formatDateTime(view[1])}
          min={0}
          max={steps}
          step={1}
          value={s1}
          onChange={(e) => onChange(view[0], at(Math.max(Number(e.target.value), s0 + minSteps)))}
        />
        <span className="w-28 shrink-0 text-xs text-slate-500">{formatDayTime(view[1])}</span>
      </label>
    </div>
  );
}

/**
 * rows        [{ ts, <lineKey>: value }] sorted by ts (what to draw now: coarse or finer)
 * lines       [{ key, name, stroke, strokeWidth?, dash?, dot?, connectNulls? }]
 * zoom        the object returned by useChartZoom
 * band        { min, max } allowed temperature range (from settings) or null
 * hours       opening hours of the centre ([{weekday, open_time, close_time}]); none = no "ศูนย์ปิด" shading
 * incidents   [{ id, at, title }] incident marks on the time axis (link to /incidents/:id)
 * markers     [{ key, at, label, stroke }] labelled vertical lines (incident page timeline)
 * loadingFiner  show the small "loading finer data" hint
 * tightY     the Y axis always follows the visible values (the band never stretches it) — calibration compare
 * tooltipFormatter  (value, name) => text | [text, name] (default: 1 decimal + °C)
 */
export default function ZoomableChart({
  rows, lines, zoom, band: bandProp = null, hours, incidents = [], markers = [], loadingFiner = false,
  tooltipFormatter, tightY = false, filterNull = true, height = 280, ariaLabel = 'กราฟอุณหภูมิ', children,
}) {
  const narrow = useNarrow();
  const band = Number.isFinite(bandProp?.min) && Number.isFinite(bandProp?.max) ? bandProp : null; // settings not loaded yet = no band
  const plotRef = useRef(null);
  const dragRef = useRef(null);
  const [drag, setDrag] = useState(null); // { a, b } while the mouse is held
  const [openMark, setOpenMark] = useState(null);
  const [pinnedMark, setPinnedMark] = useState(null);

  const full = zoom.full ?? rowsExtent(rows);
  const view = zoom.view ?? full;
  const canZoom = zoom.canZoom && view !== null;
  const data = useMemo(() => rowsInView(rows, view), [rows, view]);
  const closed = useMemo(() => (view ? closedSpans(hours, view[0], view[1]) : []), [hours, view]);
  const span = view ? view[1] - view[0] : 0;
  const longSpan = span > 36 * 3600_000;
  const ticks = useMemo(() => (view ? timeTicks(view[0], view[1], narrow ? (longSpan ? 3 : 4) : 6) : undefined), [view, narrow, longSpan]);
  const pct = (ts) => (view ? Math.min(100, Math.max(0, ((ts - view[0]) / span) * 100)) : 0);
  const plotWidth = usePlotWidth(plotRef);
  const clusters = useMemo(() => clusterMarks(incidents, view, plotWidth, MARK_GAP_PX), [incidents, view, plotWidth]);
  const hatchId = `closed-hatch-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const tight = tightY || zoom.zoomed; // zoomed in: look at the data, not at the band
  const yDomain = useMemo(() => (tight ? tightYDomain(data, lines, view) : ['auto', 'auto']), [tight, data, lines, view]);
  const bandOverflow = tight ? 'hidden' : 'extendDomain';

  const tsAt = (clientX) => {
    const r = plotRef.current.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - r.left) / (r.width || 1)));
    return view[0] + frac * span;
  };

  function onMouseDown(e) {
    if (!canZoom || e.button !== 0 || e.target.closest?.('[data-chart-mark]') || !plotRef.current) return;
    const r = plotRef.current.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
    e.preventDefault(); // a drag on the plot selects a time span, not the page text under it
    const t = tsAt(e.clientX);
    dragRef.current = { a: t, b: t, x0: e.clientX };
    setDrag({ a: t, b: t });
  }

  useEffect(() => {
    if (drag === null) return undefined;
    const move = (e) => {
      if (!dragRef.current) return;
      dragRef.current.b = tsAt(e.clientX);
      setDrag({ a: dragRef.current.a, b: dragRef.current.b });
    };
    const up = (e) => {
      const d = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (d && Math.abs(e.clientX - d.x0) >= MIN_DRAG_PX) zoom.zoomTo(d.a, tsAt(e.clientX));
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag === null, view]);

  useEffect(() => {
    if (pinnedMark === null) return undefined;
    const onKey = (e) => e.key === 'Escape' && (setPinnedMark(null), setOpenMark(null));
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pinnedMark]);

  const tickFormat = longSpan ? formatDayTime : formatTime;
  // labels near the edges grow inwards (a centred "26 พ.ย. 00:00" at the left edge ran into the Y axis on phones)
  const edgeFrac = narrow ? (longSpan ? 0.15 : 0.08) : 0.04;
  const renderTick = ({ x, y, payload }) => (
    <text x={x} y={y + 12} textAnchor={view ? tickAnchor(payload.value, view[0], view[1], edgeFrac) : 'middle'} fill="#666" fontSize={12}>
      {tickFormat(payload.value)}
    </text>
  );
  const fmtValue = tooltipFormatter ?? ((v) => formatTemp(v));
  const showClosedLegend = closed.length > 0;

  return (
    <div className="space-y-2" data-testid="zoomable-chart">
      <div className="flex min-h-[2rem] items-center gap-x-3 gap-y-1 text-sm">
        <p className="min-w-0 flex-1 text-slate-600" data-testid="zoom-status">
          {zoom.zoomed
            ? <>ช่วงที่ซูม: <span className="font-medium text-slate-800">{formatSpanText(view[0], view[1])}</span></>
            : canZoom && (
              <span className="text-xs text-slate-500">
                <span className="hidden md:inline">ลากบนกราฟเพื่อซูมเข้า · ดับเบิลคลิกเพื่อรีเซ็ต</span>
                <span className="md:hidden">เลื่อนแถบด้านล่างเพื่อเลือกช่วงที่ต้องการดู</span>
              </span>
            )}
        </p>
        <div className="ml-auto flex shrink-0 items-center gap-3">
          {loadingFiner && <span role="status" className="text-xs text-slate-500">กำลังโหลดข้อมูลละเอียด…</span>}
          {zoom.zoomed && <button type="button" className={btnRow} onClick={zoom.reset}>รีเซ็ตซูม</button>}
        </div>
      </div>

      <div
        role="group"
        aria-label={ariaLabel}
        className={`relative ${drag ? 'select-none' : ''}`}
        style={{ width: '100%', height, touchAction: 'pan-y', cursor: canZoom ? 'crosshair' : undefined }}
        onMouseDown={onMouseDown}
        onDoubleClick={() => zoom.zoomed && zoom.reset()}
      >
        <ResponsiveContainer>
          {/* keyed by the view and the data: after a zoom (or when the finer data arrives) the old tooltip index pointed at a
              different row of the new data (it showed 11:26 while the cursor stood at 11:12), so the chart starts fresh */}
          <LineChart key={`${view ? `${view[0]}-${view[1]}` : 'all'}-${data.length}-${data[0]?.ts ?? ''}`} data={data} margin={MARGIN}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis
              dataKey="ts"
              type="number"
              scale="time"
              domain={view ?? ['dataMin', 'dataMax']}
              allowDataOverflow
              ticks={ticks}
              tick={renderTick}
              interval={0} /* we pick the ticks ourselves; recharts' own overlap check assumed centred labels and dropped the edge one */
              height={X_AXIS_HEIGHT}
            />
            <YAxis domain={yDomain} unit="°C" width={Y_WIDTH} tickFormatter={(v) => (typeof v === 'number' ? v.toFixed(1) : v)} />
            <Tooltip labelFormatter={formatDateTime} formatter={fmtValue} filterNull={filterNull} />
            <defs>
              <pattern id={hatchId} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="8" height="8" fill={CLOSED_FILL} fillOpacity="0.10" />
                <line x1="0" y1="0" x2="0" y2="8" stroke={CLOSED_FILL} strokeWidth="3" strokeOpacity="0.45" />
              </pattern>
            </defs>
            {band && <ReferenceArea y1={band.min} y2={band.max} ifOverflow={bandOverflow} fill={BAND_FILL} fillOpacity={0.12} stroke="none" />}
            {/* drawn after the band: closed hours are hatched on top of it, so a fully closed view is not one muddy block */}
            {closed.map((c) => (
              <ReferenceArea key={`closed-${c.from}`} x1={c.from} x2={c.to} ifOverflow="hidden" fill={`url(#${hatchId})`} stroke="none" />
            ))}
            {band && <ReferenceLine y={band.min} stroke="#2563eb" strokeDasharray="4 4" strokeOpacity={0.7} ifOverflow={bandOverflow} />}
            {band && <ReferenceLine y={band.max} stroke="#dc2626" strokeDasharray="4 4" strokeOpacity={0.7} ifOverflow={bandOverflow} />}
            {markers.filter((m) => !view || (m.at >= view[0] && m.at <= view[1])).map((m) => (
              <ReferenceLine key={m.key} x={m.at} stroke={m.stroke} strokeWidth={2} label={{ value: m.label, position: 'insideTopLeft', fontSize: 11 }} />
            ))}
            {lines.map((l) => (
              <Line
                key={l.key}
                type="monotone"
                dataKey={l.key}
                name={l.name}
                stroke={l.stroke}
                strokeWidth={l.strokeWidth ?? 1.5}
                strokeDasharray={l.dash}
                dot={!!l.dot}
                connectNulls={l.connectNulls ?? true}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>

        {/* HTML layer exactly over the plot area: the drag selection and the incident marks */}
        <div
          ref={plotRef}
          className="pointer-events-none absolute"
          style={{ left: Y_WIDTH, right: MARGIN.right, top: MARGIN.top, bottom: X_AXIS_HEIGHT }}
        >
          {drag && (
            <div
              data-testid="zoom-selection"
              className="absolute inset-y-0 border-x border-sky-600 bg-sky-500/20"
              style={{ left: `${pct(Math.min(drag.a, drag.b))}%`, width: `${Math.abs(pct(drag.b) - pct(drag.a))}%` }}
            />
          )}
          {clusters.map((c) => (
            <IncidentMark
              key={c.key}
              cluster={c}
              open={openMark === c.key}
              pinned={pinnedMark === c.key}
              onOpen={() => setOpenMark(c.key)}
              onClose={() => setOpenMark((cur) => (cur === c.key ? null : cur))}
              onTogglePin={() => {
                const pin = pinnedMark !== c.key;
                setPinnedMark(pin ? c.key : null);
                setOpenMark(pin ? c.key : null);
              }}
            />
          ))}
        </div>
      </div>

      {canZoom && <RangeSliders full={full} view={view} zoomed={zoom.zoomed} onChange={zoom.zoomTo} />}

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600" aria-label="คำอธิบายกราฟ">
        {lines.map((l) => (
          <li key={l.key} className="flex items-center gap-1">
            <span aria-hidden="true" className="inline-block w-4 border-t-2" style={{ borderColor: l.stroke, borderTopStyle: l.dash ? 'dashed' : 'solid' }} />
            {l.name}
          </li>
        ))}
        {band && <li className="flex items-center gap-1"><Swatch style={{ background: BAND_FILL, opacity: 0.3 }} />{`ช่วงที่ยอมรับได้ ${formatRange(band.min, band.max)}`}</li>}
        {showClosedLegend && <li className="flex items-center gap-1"><Swatch style={{ backgroundImage: 'repeating-linear-gradient(45deg, rgba(100,116,139,0.55) 0 2px, rgba(100,116,139,0.12) 2px 5px)' }} />ศูนย์ปิด</li>}
        {clusters.length > 0 && <li className="flex items-center gap-1"><span aria-hidden="true" className="inline-block h-0 w-0 border-x-[5px] border-b-[9px] border-x-transparent" style={{ borderBottomColor: MARK_COLOR }} />เหตุการณ์ (แตะเพื่อดู)</li>}
      </ul>
      {children}
    </div>
  );
}
