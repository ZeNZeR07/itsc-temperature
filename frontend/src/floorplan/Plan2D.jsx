import { useMemo, useRef, useState } from 'react';
import { formatTemp } from '../lib/format.js';
import { pixelToMetres } from './coords.js';
import { gridToDataUrl } from './heatColor.js';

const AC_SIZE = 0.84;
const SENSOR_R = 0.25;
const FONT = 0.34;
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
 * Pins with `draft: true` (changed but not saved) get a dashed outline.
 */
export default function Plan2D({
  room, acUnits = [], sensors = [], heatmap = null, tMin, tMax, planUrl = null,
  editable = false, draggable = false, onPlace, onMove, onPointer, onSelect, selected = null,
  showGrid = false, marker = null,
}) {
  const svgRef = useRef(null);
  const [drag, setDrag] = useState(null);
  const [hover, setHover] = useState(null);
  const justDragged = useRef(false);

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

  function startDrag(kind, id) {
    return (e) => {
      if (!draggable) return;
      e.stopPropagation();
      setDrag({ kind, id, ...toMetres(e), moved: false });
    };
  }

  // a drag only counts while the move tool is still on (Esc / ยกเลิก mid-drag cancels it)
  const activeDrag = draggable ? drag : null;

  function onPointerMove(e) {
    if (activeDrag) {
      const p = toMetres(e);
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
      onMove?.({ kind: drag.kind, id: drag.id, x_m: drag.x_m, y_m: drag.y_m });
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

  const pos = (kind, id, x, y) => (activeDrag?.kind === kind && activeDrag.id === id ? { x: activeDrag.x_m, y: activeDrag.y_m } : { x, y });
  const noHeat = !heatmap || !heatmap.values?.some((v) => v != null);

  const W = room.width_m;
  const D = room.depth_m;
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
      {noHeat && (
        <text x={room.width_m / 2} y={room.depth_m - 0.3} fontSize={FONT} textAnchor="middle" fill="#64748b" pointerEvents="none">
          ไม่มีข้อมูล heatmap
        </text>
      )}

      {acUnits.map((ac) => {
        const { x, y } = pos('ac', ac.id, ac.x_m, ac.y_m);
        const has = ac.est_temp != null;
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
            <rect
              x={x - AC_SIZE / 2} y={y - AC_SIZE / 2} width={AC_SIZE} height={AC_SIZE} rx="0.08"
              fill={ac.draft ? '#fae8ff' : '#e2e8f0'}
              stroke={isSel('ac', ac.id) ? SELECT : ac.draft ? GHOST : '#334155'}
              strokeWidth={isSel('ac', ac.id) ? 0.12 : 0.06}
              strokeDasharray={ac.draft ? DASH : undefined}
            />
            <text x={x} y={y + FONT / 3} fontSize={FONT} textAnchor="middle" fill="#0f172a" fontWeight="bold">{ac.code}</text>
            <text x={x} y={y + AC_SIZE / 2 + FONT * 1.1} fontSize={FONT} textAnchor="middle" fill="#0f172a">
              {has ? `${formatTemp(ac.est_temp)} · ${Math.round((ac.confidence ?? 0) * 100)}%` : 'ไม่มีข้อมูล'}
            </text>
          </g>
        );
      })}

      {sensors
        .filter((s) => s.x_m != null && s.y_m != null)
        .map((s) => {
          const { x, y } = pos('sensor', s.sensorId, s.x_m, s.y_m);
          const out = s.online && s.inRange === false;
          const fill = !s.online ? '#94a3b8' : out ? '#dc2626' : '#16a34a';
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
              <circle
                cx={x} cy={y} r={SENSOR_R} fill={fill}
                stroke={isSel('sensor', s.sensorId) ? SELECT : s.draft ? GHOST : '#fff'}
                strokeWidth={isSel('sensor', s.sensorId) ? 0.1 : s.draft ? 0.07 : 0.05}
                strokeDasharray={s.draft ? DASH : undefined}
                className={out ? 'animate-blink' : undefined}
              />
              <text x={x} y={y - SENSOR_R - 0.12} fontSize={FONT} textAnchor="middle" fill="#0f172a">
                {s.name} {s.online ? formatTemp(s.temp ?? null) : 'ออฟไลน์'}
              </text>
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

  if (!showGrid) return svg;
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
