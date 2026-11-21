import { useEffect, useMemo, useRef, useState } from 'react';
import { ESTIMATE_NOTE } from '../lib/format.js';
import { acEstimateText } from './acLabel.js';
import { sensorFill, sensorValueText } from './sensorLabel.js';
import { isWallAc, snapToWall, wallBar2d } from './acKind.js';
import { pixelToMetres } from './coords.js';
import { gridToDataUrl } from './heatColor.js';
import { clampPin, initialPhoneZoom, LABEL_PX, LABEL_PX_DESKTOP, labelBox, labelFontMetres, layoutLabels, nextZoom, pinchZoom, ZOOM_STEPS } from './labelLayout.js';

const AC_SIZE = 0.84;
const SENSOR_R = 0.25;
const NOTE_KEY = 'heat-note'; // the no-heatmap note takes part in label layout (it yields to every pin)
const GHOST = '#d946ef'; // same placement-marker colour as the 3D view
const SELECT = '#0284c7';
const DASH = '0.16 0.1'; // outline of pins that are only in the draft (not saved yet)

// Tick step for the rulers: every metre for normal rooms, coarser for very large ones.
const rulerStep = (len) => (len <= 30 ? 1 : Math.ceil(len / 30));
const ticks = (len, step) => Array.from({ length: Math.floor(len / step) + 1 }, (_, i) => i * step);

/**
 * Room plan in metres (viewBox = room size, x from left, y from top).
 * `editable`  -> clicks call onPlace({x_m, y_m}).
 * `draggable` -> pins can be dragged; onMove({kind, id, x_m, y_m}) on release.
 * `onPointer`  -> live {x_m, y_m} under the cursor while placing or dragging (null when it leaves).
 * `onSelect`   -> a click on a pin (when not placing) calls onSelect({kind, id}); `selected` highlights one.
 * `showGrid`   -> 1 m grid on the plan plus metre rulers along the top and left edges (editing mode).
 * `marker`     -> {x_m, y_m} of an AC that is being added (its code/name form is open).
 * `noDataReason` -> why the room has no data (e.g. no sensors); written once as the heatmap note (AC labels without an estimate are always the short "~ ข้อมูลไม่พอ").
 * Labels are sized in SCREEN pixels (not plan units): the same readable size whatever the room size, image size or zoom;
 *   a label that would overlap another one is hidden (the pin stays; hover title / click / the cards list have the value).
 * `planPx`     -> width of the plan on screen in px (measured from the svg; pass it only to override, e.g. in tests).
 * `compact`    -> phone layout: zoom +/- controls (the plan scrolls when zoomed), a sensor label is the value only (the name
 *                 is in the cards list under the plan).
 * AC `kind`: 'cassette' (default) = square; 'wall' = thin bar flush with the wall + an airflow arrow (facing_deg). A wall AC being
 *   dragged snaps to the nearest wall, and onMove then also carries facing_deg.
 * Pins with `draft: true` (changed but not saved) get a dashed outline.
 */
export default function Plan2D({
  room, acUnits = [], sensors = [], heatmap = null, tMin, tMax, planUrl = null,
  editable = false, draggable = false, onPlace, onMove, onPointer, onSelect, selected = null,
  showGrid = false, marker = null, noDataReason = null, compact = false, planPx = null,
}) {
  const svgRef = useRef(null);
  const [drag, setDrag] = useState(null);
  const [hover, setHover] = useState(null);
  const justDragged = useRef(false);
  const [zoom, setZoom] = useState(1);
  const [openZoom, setOpenZoom] = useState(1); // the zoom the phone plan opened at (readable); below it the labels are left out
  const [basePx, setBasePx] = useState(358);
  const scrollRef = useRef(null);
  const pinch = useRef(null); // {dist, zoom} while two fingers are down on the plan
  const autoZoomed = useRef(null); // 'WxD' of the room the opening zoom was chosen for; null until the plan is measured
  const userZoomed = useRef(false); // once the user zooms by hand the opening zoom never overrides it
  const setZoomByUser = (next) => {
    userZoomed.current = true;
    setZoom(next);
  };

  // width of the plan at zoom 1, to keep labels the same size on screen while zooming
  useEffect(() => {
    const el = scrollRef.current;
    if (!compact || !el) return undefined;
    const measure = () => {
      if (!(el.clientWidth > 0)) return;
      setBasePx(el.clientWidth);
      // a long flat room opens zoomed in (see initialPhoneZoom); measured once per room, never after the user zoomed by hand
      const key = `${room.width_m}x${room.depth_m}`;
      if (autoZoomed.current !== key && !userZoomed.current) {
        autoZoomed.current = key;
        const z = initialPhoneZoom({ roomWidth: room.width_m, roomDepth: room.depth_m, basePx: el.clientWidth });
        setOpenZoom(z);
        setZoom(z);
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [compact, room.width_m, room.depth_m]);

  // width of the svg on screen: labels are sized from it (also for desktop, where a small plan image is stretched wide)
  const [measured, setMeasured] = useState(null);
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return undefined;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setMeasured(w);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const heatUrl = useMemo(() => gridToDataUrl(heatmap, tMin, tMax), [heatmap, tMin, tMax]);

  function toMetres(e) {
    return pixelToMetres(room, svgRef.current.getBoundingClientRect(), e.clientX, e.clientY);
  }

  function onClick(e) {
    if (justDragged.current) {
      justDragged.current = false;
      return;
    }
    if (editable && onPlace) onPlace(toMetres(e));
  }

  const wallIds = new Set(acUnits.filter(isWallAc).map((a) => a.id));
  // a wall AC follows the pointer along the nearest wall (and turns to face into the room)
  function snapped(kind, id, p) {
    if (kind !== 'ac' || !wallIds.has(id)) return p;
    const { x_m, y_m, facing_deg } = snapToWall(room, p.x_m, p.y_m);
    return { x_m, y_m, facing_deg };
  }

  function startDrag(kind, id) {
    return (e) => {
      if (!draggable) return;
      e.stopPropagation();
      setDrag({ kind, id, ...snapped(kind, id, toMetres(e)), moved: false });
    };
  }

  // a drag only counts while the move tool is still on (Esc / ยกเลิก mid-drag cancels it)
  const activeDrag = draggable ? drag : null;

  function onPointerMove(e) {
    if (activeDrag) {
      const p = snapped(activeDrag.kind, activeDrag.id, toMetres(e));
      setDrag((d) => ({ ...d, ...p, moved: true }));
      onPointer?.(p);
    } else if (editable) {
      const p = toMetres(e);
      setHover(p);
      onPointer?.(p);
    }
  }

  function onPointerLeave() {
    if (hover) setHover(null);
    if (editable || activeDrag) onPointer?.(null);
    endDrag();
  }

  function endDrag() {
    if (!drag) return;
    if (!editable) onPointer?.(null);
    if (activeDrag?.moved) {
      justDragged.current = true;
      onMove?.({ kind: drag.kind, id: drag.id, x_m: drag.x_m, y_m: drag.y_m, ...(drag.facing_deg !== undefined && { facing_deg: drag.facing_deg }) });
    }
    setDrag(null);
  }

  function onPinClick(kind, id) {
    return (e) => {
      if (editable) return; // placing: the click goes to the plan
      e.stopPropagation();
      if (justDragged.current) {
        justDragged.current = false;
        return;
      }
      onSelect?.({ kind, id });
    };
  }
  const isSel = (kind, id) => selected?.kind === kind && selected.id === id;

  const W = room.width_m;
  const D = room.depth_m;
  const shownPx = planPx ?? measured ?? (compact ? basePx * zoom : 900);
  const font = labelFontMetres({ roomWidth: W, basePx: shownPx, zoom: 1, px: compact ? LABEL_PX : LABEL_PX_DESKTOP });

  const dragging = (kind, id) => activeDrag?.kind === kind && activeDrag.id === id;
  // where a pin is drawn: a sensor circle / ceiling cassette saved on or past a wall is kept fully inside the plan (not cut in
  // half by the viewBox); a wall AC is meant to sit flush with the wall, so it is not moved.
  const pos = (kind, id, x, y) => {
    const p = dragging(kind, id) ? { x: activeDrag.x_m, y: activeDrag.y_m } : { x, y };
    if (kind === 'ac' && wallIds.has(id)) return p;
    const r = kind === 'ac' ? AC_SIZE / 2 : SENSOR_R;
    return { x: clampPin(p.x, r, W), y: clampPin(p.y, r, D) };
  };
  // wall AC: bar + arrow geometry and where its code / estimate text goes (beside the arrow tip, inside the room)
  const wallGeo = (ac, x, y) => {
    const facing = dragging('ac', ac.id) ? activeDrag.facing_deg : ac.facing_deg;
    const g = wallBar2d({ x_m: x, y_m: y, facing_deg: facing ?? 0 });
    const { to, dx, dy } = g.arrow;
    const side = dx !== 0;
    const anchor = side ? (dx > 0 ? 'start' : 'end') : 'middle';
    const tx = side ? to.x + dx * 0.1 : to.x;
    const codeY = side ? y - 0.05 : dy > 0 ? to.y + font + 0.05 : to.y - font * 2.2 - 0.1;
    const estY = side ? y + font * 1.1 - 0.05 : dy > 0 ? codeY + font * 1.1 : to.y - 0.1;
    return { ...g, anchor, tx, codeY, estY };
  };
  const noHeat = !heatmap || !heatmap.values?.some((v) => v != null);


  // value label per pin (ACs first, so a sensor label yields to an AC label), minus the overlapping ones.
  // An AC's code is always drawn inside its box, so a hidden value label never leaves an anonymous box.
  const placedSensors = sensors.filter((s) => s.x_m != null && s.y_m != null);
  const labelOf = {};
  {
    const items = [];
    // what a label must stay off: every AC box / bar (+ the code beside a wall AC) and every sensor circle — except its own pin
    const obstacles = [];
    for (const ac of acUnits) {
      const { x, y } = pos('ac', ac.id, ac.x_m, ac.y_m);
      const key = `ac-${ac.id}`;
      const text = acEstimateText(ac);
      if (isWallAc(ac)) {
        const w = wallGeo(ac, x, y);
        // below the arrow tip, or above it when something sits there
        items.push({ key, x: w.arrow.to.x + w.arrow.dx * 1, y: w.estY, text, alt: text, altY: w.estY - font * 2.4 });
        obstacles.push({ owner: key, x0: w.rect.x, x1: w.rect.x + w.rect.width, y0: w.rect.y, y1: w.rect.y + w.rect.height });
        obstacles.push({ owner: key, ...labelBox({ x: w.tx, y: w.codeY, text: ac.code }, font) });
      } else {
        // below the box: clear of the (selected) border and of Thai tone marks, which reach ~1.3 font above the baseline
        items.push({ key, x, y: y + AC_SIZE / 2 + 0.06 + font * 1.3, text, alt: text, altY: y - AC_SIZE / 2 - 0.1 });
        obstacles.push({ owner: key, x0: x - AC_SIZE / 2, x1: x + AC_SIZE / 2, y0: y - AC_SIZE / 2, y1: y + AC_SIZE / 2 });
      }
    }
    for (const s of placedSensors) {
      const { x, y } = pos('sensor', s.sensorId, s.x_m, s.y_m);
      const key = `sensor-${s.sensorId}`;
      // value only on a phone: the name is in the cards under the plan, and a long label covers the neighbouring AC boxes
      const text = compact ? sensorValueText(s) : `${s.name} ${sensorValueText(s)}`;
      items.push({ key, x, y: y - SENSOR_R - 0.12, text, alt: sensorValueText(s), altY: y + SENSOR_R + 0.05 + font * 1.3 });
      obstacles.push({ owner: key, x0: x - SENSOR_R, x1: x + SENSOR_R, y0: y - SENSOR_R, y1: y + SENSOR_R });
    }
    // the "no heatmap" note comes last: bottom centre, else the top wall, else it is left out (the cards list has the reason)
    if (noHeat) items.push({ key: NOTE_KEY, x: W / 2, y: D - 0.3, text: noDataReason ?? 'ยังไม่มีข้อมูลแผนที่ความร้อน', altY: font * 1.4 });
    // the whole plan of a long room on a phone (below the opening zoom): labels would cover the AC boxes and each other → pins only
    const pinsOnly = compact && zoom < openZoom;
    for (const [key, it] of layoutLabels(items, font, W, obstacles, D)) if (!pinsOnly || key === NOTE_KEY) labelOf[key] = it;
  }
  // AC code inside the box: as large as fits (never above the label size)
  const codeFont = (code) => Math.min(font, (AC_SIZE * 0.9) / (Math.max(1, [...code.replace(/\p{M}/gu, '')].length) * 0.55));

  const svg = (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${room.width_m} ${room.depth_m}`}
      className={`block w-full min-w-0 bg-slate-50 border border-slate-300 rounded ${editable ? 'cursor-crosshair' : ''}`}
      role="img"
      aria-label={`ผังห้อง ${room.name}`}
      onClick={onClick}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerLeave={onPointerLeave}
    >
      {planUrl ? (
        <image href={planUrl} x="0" y="0" width={room.width_m} height={room.depth_m} preserveAspectRatio="none" />
      ) : (
        <rect x="0" y="0" width={room.width_m} height={room.depth_m} fill="#f8fafc" stroke="#64748b" strokeWidth="0.06" />
      )}
      {heatUrl && (
        <image href={heatUrl} x="0" y="0" width={room.width_m} height={room.depth_m} preserveAspectRatio="none" style={{ imageRendering: 'auto' }} pointerEvents="none" />
      )}
      {showGrid && (
        <g data-testid="grid-1m" pointerEvents="none" stroke="#94a3b8" strokeWidth="0.015" opacity="0.8">
          {ticks(W, 1).filter((x) => x > 0 && x < W).map((x) => (
            <line key={`x${x}`} data-axis="x" x1={x} y1={0} x2={x} y2={D} strokeWidth={x % 5 === 0 ? 0.035 : 0.015} />
          ))}
          {ticks(D, 1).filter((y) => y > 0 && y < D).map((y) => (
            <line key={`y${y}`} data-axis="y" x1={0} y1={y} x2={W} y2={y} strokeWidth={y % 5 === 0 ? 0.035 : 0.015} />
          ))}
        </g>
      )}
      {noHeat && labelOf[NOTE_KEY] && (
        <text data-testid="heat-note" x={labelOf[NOTE_KEY].x} y={labelOf[NOTE_KEY].y} fontSize={font} textAnchor="middle" fill="#64748b" pointerEvents="none">
          {labelOf[NOTE_KEY].text}
        </text>
      )}

      {acUnits.map((ac) => {
        const { x, y } = pos('ac', ac.id, ac.x_m, ac.y_m);
        const wall = isWallAc(ac) ? wallGeo(ac, x, y) : null;
        return (
          <g
            key={ac.id}
            data-testid="ac-pin"
            data-draft={ac.draft ? 'true' : 'false'}
            data-selected={isSel('ac', ac.id) ? 'true' : 'false'}
            onPointerDown={startDrag('ac', ac.id)}
            onClick={onPinClick('ac', ac.id)}
            className={draggable ? 'cursor-move' : onSelect && !editable ? 'cursor-pointer' : ''}
          >
            <title>{`${ac.code}: ${ESTIMATE_NOTE}`}</title>
            {wall ? (
              <>
                <rect
                  data-testid="ac-icon-wall"
                  x={wall.rect.x} y={wall.rect.y} width={wall.rect.width} height={wall.rect.height} rx="0.05"
                  fill={ac.draft ? '#fae8ff' : '#e2e8f0'}
                  stroke={isSel('ac', ac.id) ? SELECT : ac.draft ? GHOST : '#334155'}
                  strokeWidth={isSel('ac', ac.id) ? 0.1 : 0.05}
                  strokeDasharray={ac.draft ? DASH : undefined}
                />
                <g data-testid="ac-wall-arrow" pointerEvents="none" stroke="#0369a1" fill="#0369a1" strokeWidth="0.06" strokeLinecap="round">
                  <line x1={wall.arrow.from.x} y1={wall.arrow.from.y} x2={wall.arrow.to.x - wall.arrow.dx * 0.12} y2={wall.arrow.to.y - wall.arrow.dy * 0.12} />
                  <polygon
                    stroke="none"
                    points={`${wall.arrow.to.x},${wall.arrow.to.y} ${wall.arrow.to.x - wall.arrow.dx * 0.2 - wall.arrow.dy * 0.1},${wall.arrow.to.y - wall.arrow.dy * 0.2 + wall.arrow.dx * 0.1} ${wall.arrow.to.x - wall.arrow.dx * 0.2 + wall.arrow.dy * 0.1},${wall.arrow.to.y - wall.arrow.dy * 0.2 - wall.arrow.dx * 0.1}`}
                  />
                </g>
              </>
            ) : (
              <rect
                data-testid="ac-icon-cassette"
                x={x - AC_SIZE / 2} y={y - AC_SIZE / 2} width={AC_SIZE} height={AC_SIZE} rx="0.08"
                fill={ac.draft ? '#fae8ff' : '#e2e8f0'}
                stroke={isSel('ac', ac.id) ? SELECT : ac.draft ? GHOST : '#334155'}
                strokeWidth={isSel('ac', ac.id) ? 0.12 : 0.06}
                strokeDasharray={ac.draft ? DASH : undefined}
              />
            )}
            <text data-testid="ac-code" x={wall ? wall.tx : x} y={wall ? wall.codeY : y + codeFont(ac.code) / 3} fontSize={codeFont(ac.code)} textAnchor={wall ? wall.anchor : 'middle'} fill="#0f172a" fontWeight="bold">{ac.code}</text>
            {labelOf[`ac-${ac.id}`] && (
              <text data-testid="pin-label" x={labelOf[`ac-${ac.id}`].x} y={labelOf[`ac-${ac.id}`].y} fontSize={font} textAnchor="middle" fill="#0f172a" fontWeight="bold" stroke="#f8fafc" strokeWidth={font * 0.25} paintOrder="stroke">
                {labelOf[`ac-${ac.id}`].text}
              </text>
            )}
          </g>
        );
      })}

      {placedSensors
        .map((s) => {
          const { x, y } = pos('sensor', s.sensorId, s.x_m, s.y_m);
          const out = s.online && s.inRange === false;
          const fill = sensorFill(s);
          return (
            <g
              key={s.sensorId}
              data-testid="sensor-pin"
              data-draft={s.draft ? 'true' : 'false'}
              data-selected={isSel('sensor', s.sensorId) ? 'true' : 'false'}
              onPointerDown={startDrag('sensor', s.sensorId)}
              onClick={onPinClick('sensor', s.sensorId)}
              className={draggable ? 'cursor-move' : onSelect && !editable ? 'cursor-pointer' : ''}
            >
              <title>{`${s.name}: ${sensorValueText(s)}`}</title>
              <circle
                cx={x} cy={y} r={SENSOR_R} fill={fill}
                stroke={isSel('sensor', s.sensorId) ? SELECT : s.draft ? GHOST : '#fff'}
                strokeWidth={isSel('sensor', s.sensorId) ? 0.1 : s.draft ? 0.07 : 0.05}
                strokeDasharray={s.draft ? DASH : undefined}
                className={out ? 'animate-blink' : undefined}
              />
              {labelOf[`sensor-${s.sensorId}`] && (
                <text data-testid="pin-label" x={labelOf[`sensor-${s.sensorId}`].x} y={labelOf[`sensor-${s.sensorId}`].y} fontSize={font} textAnchor="middle" fill="#0f172a" stroke="#f8fafc" strokeWidth={font * 0.25} paintOrder="stroke">
                  {labelOf[`sensor-${s.sensorId}`].text}
                </text>
              )}
            </g>
          );
        })}

      {editable && hover && (
        <g data-testid="place-ghost" pointerEvents="none">
          <line x1={hover.x_m} y1={0} x2={hover.x_m} y2={room.depth_m} stroke={GHOST} strokeWidth="0.02" strokeDasharray="0.1 0.1" />
          <line x1={0} y1={hover.y_m} x2={room.width_m} y2={hover.y_m} stroke={GHOST} strokeWidth="0.02" strokeDasharray="0.1 0.1" />
          <circle cx={hover.x_m} cy={hover.y_m} r={SENSOR_R} fill={GHOST} fillOpacity="0.35" stroke={GHOST} strokeWidth="0.05" />
        </g>
      )}
      {marker && (
        <g data-testid="pending-marker" pointerEvents="none">
          <rect
            x={marker.x_m - AC_SIZE / 2} y={marker.y_m - AC_SIZE / 2} width={AC_SIZE} height={AC_SIZE} rx="0.08"
            fill={GHOST} fillOpacity="0.3" stroke={GHOST} strokeWidth="0.06" strokeDasharray={DASH}
          />
        </g>
      )}
    </svg>
  );

  // two-finger pinch on the plan (one finger still scrolls it; the browser's own page zoom is off here by touch-action)
  const fingerDist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  function onPinchStart(e) {
    pinch.current = e.touches.length === 2 ? { dist: fingerDist(e.touches), zoom } : null;
  }
  function onPinchMove(e) {
    if (pinch.current && e.touches.length === 2) setZoomByUser(pinchZoom(pinch.current.zoom, pinch.current.dist, fingerDist(e.touches)));
  }
  function onPinchEnd(e) {
    if (e.touches.length < 2) pinch.current = null;
  }

  const body = showGrid ? withRulers(svg, W, D) : svg;
  if (!compact) return body;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2" role="group" aria-label="ซูมผัง">
        <button type="button" aria-label="ซูมออก" disabled={zoom <= ZOOM_STEPS[0]} onClick={() => setZoomByUser((z) => nextZoom(z, -1))} className="h-11 w-11 rounded border bg-white text-xl disabled:opacity-40">−</button>
        <button type="button" aria-label="ซูมเข้า" disabled={zoom >= ZOOM_STEPS.at(-1)} onClick={() => setZoomByUser((z) => nextZoom(z, 1))} className="h-11 w-11 rounded border bg-white text-xl disabled:opacity-40">+</button>
        <button type="button" aria-label="ดูทั้งผัง" disabled={zoom === 1} onClick={() => setZoomByUser(1)} className="h-11 rounded border bg-white px-3 text-sm disabled:opacity-40">ทั้งผัง</button>
        <span data-testid="plan-zoom-level" className="text-sm text-slate-600">{Math.round(zoom * 100)}%</span>
        {zoom > 1 && <span className="text-xs text-slate-500">ลากเพื่อเลื่อนดูผัง</span>}
      </div>
      <div
        ref={scrollRef}
        className="overflow-auto rounded"
        style={{ touchAction: 'pan-x pan-y' }}
        onTouchStart={onPinchStart}
        onTouchMove={onPinchMove}
        onTouchEnd={onPinchEnd}
        onTouchCancel={onPinchEnd}
      >
        <div data-testid="plan-zoom-inner" style={{ width: `${zoom * 100}%` }}>{body}</div>
      </div>
    </div>
  );
}

function withRulers(svg, W, D) {
  const sx = rulerStep(W);
  const sy = rulerStep(D);
  return (
    <div className="text-[10px] leading-none text-slate-500 select-none">
      <div className="flex">
        <div className="w-7 shrink-0" />
        <div data-testid="ruler-x" aria-hidden="true" className="relative h-4 flex-1 border-b border-slate-300">
          {ticks(W, sx).map((x) => (
            <span key={x} className="absolute bottom-0.5 -translate-x-1/2 whitespace-nowrap" style={{ left: `${(x / W) * 100}%` }}>
              {x === 0 ? '0 ม.' : x}
            </span>
          ))}
        </div>
      </div>
      <div className="flex">
        <div data-testid="ruler-y" aria-hidden="true" className="relative w-7 shrink-0 border-r border-slate-300">
          {ticks(D, sy).map((y) => (
            <span key={y} className="absolute right-1 -translate-y-1/2 whitespace-nowrap" style={{ top: `${(y / D) * 100}%` }}>
              {y}
            </span>
          ))}
        </div>
        <div className="flex-1 min-w-0">{svg}</div>
      </div>
    </div>
  );
}
