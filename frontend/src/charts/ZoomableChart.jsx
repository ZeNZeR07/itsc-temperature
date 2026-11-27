import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDateTime, formatDayTime, formatRange, formatTemp, formatTime } from '../lib/format.js';
import { closedSpans } from '../lib/openHours.js';
import { MIN_SPAN_MS, formatSpanText, rowsExtent, timeTicks } from './zoom.js';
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

function Swatch({ className = '', style }) {
  return <span aria-hidden="true" className={`inline-block h-3 w-4 rounded-sm ${className}`} style={style} />;
}

function IncidentMark({ mark, left, open, pinned, onOpen, onClose, onTogglePin }) {
  const alignRight = left > 55;
  return (
    <span
      data-chart-mark
      className="pointer-events-auto absolute bottom-0 -translate-x-1/2"
      style={{ left: `${left}%` }}
      onMouseEnter={onOpen}
      onMouseLeave={() => !pinned && onClose()}
    >
      <button
        type="button"
        aria-label={`เหตุการณ์: ${mark.title}`}
        aria-expanded={open}
        onClick={onTogglePin}
        onFocus={onOpen}
        onBlur={() => !pinned && onClose()}
        className="block h-5 w-5 -mb-px focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded-sm"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true" className="h-5 w-5">
          <path d="M10 3 L18 17 L2 17 Z" fill={MARK_COLOR} stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <span
          data-testid="incident-popover"
          className={`absolute bottom-full z-20 mb-1 w-56 rounded-md border border-slate-200 bg-white p-2 text-left text-xs shadow-lg ${alignRight ? 'right-0' : 'left-0'}`}
        >
          <span className="block font-medium text-slate-900">{mark.title}</span>
          <span className="block text-slate-500">{formatDateTime(mark.at)}</span>
          <Link to={`/incidents/${mark.id}`} className="mt-1 inline-block text-sky-700 underline">ดูเหตุการณ์</Link>
        </span>
      )}
    </span>
  );
}

// Two sliders (start / end of the window): finger-sized thumbs, also reachable with the keyboard. Hidden on a wide screen until zoomed.
function RangeSliders({ full, view, zoomed, onChange }) {
  const steps = Math.max(1, Math.floor((full[1] - full[0]) / MIN));
  const minSteps = Math.ceil(MIN_SPAN_MS / MIN);
  const toStep = (ms) => Math.min(steps, Math.max(0, Math.round((ms - full[0]) / MIN)));
  const s0 = toStep(view[0]);
  const s1 = toStep(view[1]);
  const at = (step) => (step >= steps ? full[1] : full[0] + step * MIN);
  return (
    <div data-testid="zoom-sliders" className={`space-y-1 ${zoomed ? '' : 'md:sr-only'}`}>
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
 * tooltipFormatter  (value, name) => text | [text, name] (default: 1 decimal + °C)
 */
export default function ZoomableChart({
  rows, lines, zoom, band: bandProp = null, hours, incidents = [], markers = [], loadingFiner = false,
  tooltipFormatter, filterNull = true, height = 280, ariaLabel = 'กราฟอุณหภูมิ', children,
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
  const marksInView = view ? incidents.filter((m) => m.at >= view[0] && m.at <= view[1]) : [];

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
  const fmtValue = tooltipFormatter ?? ((v) => formatTemp(v));
  const showClosedLegend = closed.length > 0;

  return (
    <div className="space-y-2" data-testid="zoomable-chart">
      <div className="flex min-h-[2rem] flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
        <p className="text-slate-600" data-testid="zoom-status">
          {zoom.zoomed
            ? <>ช่วงที่ซูม: <span className="font-medium text-slate-800">{formatSpanText(view[0], view[1])}</span></>
            : canZoom && (
              <span className="text-xs text-slate-500">
                <span className="hidden md:inline">ลากบนกราฟเพื่อซูมเข้า · ดับเบิลคลิกเพื่อรีเซ็ต</span>
                <span className="md:hidden">เลื่อนแถบด้านล่างเพื่อเลือกช่วงที่ต้องการดู</span>
              </span>
            )}
        </p>
        <div className="flex items-center gap-3">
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
          <LineChart data={data} margin={MARGIN}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis
              dataKey="ts"
              type="number"
              scale="time"
              domain={view ?? ['dataMin', 'dataMax']}
              allowDataOverflow
              ticks={ticks}
              tickFormatter={tickFormat}
              height={X_AXIS_HEIGHT}
            />
            <YAxis domain={['auto', 'auto']} unit="°C" width={Y_WIDTH} tickFormatter={(v) => (typeof v === 'number' ? v.toFixed(1) : v)} />
            <Tooltip labelFormatter={formatDateTime} formatter={fmtValue} filterNull={filterNull} />
            {closed.map((c) => (
              <ReferenceArea key={`closed-${c.from}`} x1={c.from} x2={c.to} ifOverflow="hidden" fill={CLOSED_FILL} fillOpacity={0.18} stroke="none" />
            ))}
            {band && <ReferenceArea y1={band.min} y2={band.max} ifOverflow="extendDomain" fill={BAND_FILL} fillOpacity={0.12} stroke="none" />}
            {band && <ReferenceLine y={band.min} stroke="#2563eb" strokeDasharray="4 4" strokeOpacity={0.7} ifOverflow="extendDomain" />}
            {band && <ReferenceLine y={band.max} stroke="#dc2626" strokeDasharray="4 4" strokeOpacity={0.7} ifOverflow="extendDomain" />}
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
          {marksInView.map((m) => (
            <IncidentMark
              key={m.id}
              mark={m}
              left={pct(m.at)}
              open={openMark === m.id}
              pinned={pinnedMark === m.id}
              onOpen={() => setOpenMark(m.id)}
              onClose={() => setOpenMark((cur) => (cur === m.id ? null : cur))}
              onTogglePin={() => {
                const pin = pinnedMark !== m.id;
                setPinnedMark(pin ? m.id : null);
                setOpenMark(pin ? m.id : null);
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
        {showClosedLegend && <li className="flex items-center gap-1"><Swatch style={{ background: CLOSED_FILL, opacity: 0.35 }} />ศูนย์ปิด</li>}
        {marksInView.length > 0 && <li className="flex items-center gap-1"><span aria-hidden="true" className="inline-block h-0 w-0 border-x-[5px] border-b-[9px] border-x-transparent" style={{ borderBottomColor: MARK_COLOR }} />เหตุการณ์ (แตะเพื่อดู)</li>}
      </ul>
      {children}
    </div>
  );
}
