import { Component, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useThree } from '@react-three/fiber';
import { Html, OrbitControls, useGLTF } from '@react-three/drei';
import { ESTIMATE_NOTE } from '../lib/format.js';
import { acEstimateText } from './acLabel.js';
import { sensorFill, sensorValueText } from './sensorLabel.js';
import { cameraFor, VIEWS } from './camera3d.js';
import { clientToNdc, metresToWorld, pickPinOnRay, rayFloorHit, rayPlaneHit } from './coords.js';
import { COARSE_QUERY, useMediaQuery } from '../hooks/useMediaQuery.js';
import { snapToWall, wallAcPlacement3d, isWallAc } from './acKind.js';
import { createFloorEditor } from './floorEditor.js';
import { gridToCanvas } from './heatColor.js';
import { hint3d } from './hint3d.js';
import { clampPin, rectsOverlap } from './labelLayout.js';
import { buildCoWorkingScene } from './scenes/coWorkingScene.js';

// 1) uploaded .glb  2) built-in scene  3) auto-generated from the room size.
export function pickSceneMode(room) {
  if (room?.model3d_path) return 'glb';
  if (room?.builtin_scene === 'co_working') return 'co_working';
  return 'auto';
}

export function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

// `nonce` changes on every view-button click, so clicking the current view again resets an orbited camera.
function CameraRig({ view, room, nonce }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls);
  const size = useThree((s) => s.size);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const measured = size.width > 0 && size.height > 0; // the first frame may still be 0 × 0
  useEffect(() => {
    const { width, height } = sizeRef.current;
    // the opening camera fits the whole room into THIS canvas (a phone canvas is narrow); a later resize keeps the orbit
    const { position, target } = cameraFor(view, room, height > 0 ? width / height : undefined);
    const damping = controls?.enableDamping;
    if (controls) {
      // flush leftover orbit inertia first, otherwise damping keeps turning the camera after the reset
      controls.enableDamping = false;
      controls.update();
    }
    camera.position.set(...position);
    camera.lookAt(...target);
    if (controls) {
      controls.target.set(...target);
      controls.update();
      controls.enableDamping = damping;
    }
  }, [view, room, camera, controls, nonce, measured]);
  return null;
}

function AutoScene({ room }) {
  const { width_m: w, depth_m: d } = room;
  const h = room.height_m ?? 3;
  return (
    <group>
      <mesh position={[w / 2, -0.01, d / 2]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial color="#e2e8f0" />
      </mesh>
      <mesh position={[w / 2, h / 2, d / 2]}>
        <boxGeometry args={[w, h, d]} />
        <meshStandardMaterial color="#94a3b8" transparent opacity={0.15} depthWrite={false} />
      </mesh>
      <lineSegments position={[w / 2, h / 2, d / 2]}>
        <edgesGeometry args={[new THREE.BoxGeometry(w, h, d)]} />
        <lineBasicMaterial color="#475569" />
      </lineSegments>
    </group>
  );
}

function CoWorkingScene() {
  // ACs come from the database (AcUnits3D), so they follow placing / moving / disabling
  const group = useMemo(() => buildCoWorkingScene(THREE, { acUnits: false }), []);
  return <primitive object={group} />;
}

function GlbScene({ room }) {
  const { scene } = useGLTF(room.model3d_url ?? `/api/rooms/${room.id}/model3d?v=${encodeURIComponent(room.model3d_path)}`); // ?v= : a re-upload must not hit drei's cache; model3d_url = a picked file not saved yet (blob:)
  const cloned = useMemo(() => scene.clone(true), [scene]);
  return (
    <primitive
      object={cloned}
      scale={room.model3d_scale ?? 1}
      rotation={[0, ((room.model3d_rotation_y ?? 0) * Math.PI) / 180, 0]}
      position={[room.model3d_offset_x ?? 0, room.model3d_offset_y ?? 0, room.model3d_offset_z ?? 0]}
    />
  );
}

class SceneBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function HeatFloor({ room, heatmap, tMin, tMax }) {
  const canvas = useMemo(() => gridToCanvas(heatmap, tMin, tMax, 0.6), [heatmap, tMin, tMax]);
  if (!canvas) return null;
  return (
    <mesh position={[room.width_m / 2, 0.03, room.depth_m / 2]} rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[room.width_m, room.depth_m]} />
      <meshBasicMaterial transparent depthWrite={false}>
        <canvasTexture attach="map" image={canvas} needsUpdate />
      </meshBasicMaterial>
    </mesh>
  );
}

const SENSOR_HEIGHT = 1.2; // sensor spheres float at desk height above their floor position
const PICK_RADIUS = 0.35; // a bit larger than the sphere so it is easy to grab
const AC_PICK_RADIUS = 0.6; // around the 0.84 m ceiling cassette
const GHOST = '#d946ef'; // placement/drag marker: a colour not used by any legend entry
const SELECT = '#0284c7';
const acHeight = (room) => (room.height_m ?? 3) - 0.1; // centre of a 0.2 m cassette under the ceiling

const label = { fontSize: 12, background: 'rgba(255,255,255,.85)', padding: '1px 4px', borderRadius: 4, whiteSpace: 'nowrap', pointerEvents: 'none' };
const labelStyle = (draft, sel, compact = false) => ({
  ...label,
  ...(compact ? { fontSize: 11, padding: '0 3px' } : null),
  border: sel ? `2px solid ${SELECT}` : draft ? `1px dashed ${GHOST}` : '1px solid transparent',
});
// Keeps the [data-label3d] elements inside `root` from piling up on screen. AC labels first (priority), then sensors; DOM order
// inside each group. A label that overlaps one already shown switches to its short text (<span data-full> / <span data-short>,
// e.g. 'AC-T1 ~24.2 °C' → 'AC-T1'); when that still overlaps it gets visibility:hidden (it keeps its box, so it can come back).
export function hideOverlapping3dLabels(root) {
  if (!root) return;
  const all = [...root.querySelectorAll('[data-label3d]')];
  const els = [...all.filter((el) => el.dataset.testid === 'ac-label-3d'), ...all.filter((el) => el.dataset.testid !== 'ac-label-3d')];
  const kept = [];
  for (const el of els) {
    const full = el.querySelector('[data-full]');
    const short = el.querySelector('[data-short]');
    const show = (which) => {
      if (!full || !short) return;
      const f = which === 'short' ? 'none' : '';
      const sh = which === 'short' ? '' : 'none';
      if (full.style.display !== f) full.style.display = f;
      if (short.style.display !== sh) short.style.display = sh;
    };
    show('full');
    let rect = el.getBoundingClientRect();
    let ok = !kept.some((k) => rectsOverlap(k, rect));
    if (!ok && short) {
      show('short');
      rect = el.getBoundingClientRect();
      ok = !kept.some((k) => rectsOverlap(k, rect));
      if (!ok) show('full');
    }
    const v = ok ? '' : 'hidden';
    if (el.style.visibility !== v) el.style.visibility = v;
    if (ok) kept.push(rect);
  }
}

const DRAFT_TAG = ' (ยังไม่บันทึก)';

// A wall AC follows the pointer along the nearest wall while it is dragged.
const dragPos = (room, a, drag) => ({ ...a, ...snapToWall(room, drag.x_m, drag.y_m) });

// Wall-mounted AC: a flat box on the wall at mount_height_m, its depth axis along the facing (into the room).
function WallAc3D({ ac, draft, dragging, sel }) {
  const { size, position, rotationY } = wallAcPlacement3d(ac);
  const edges = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(...size)), [size]);
  return (
    <group position={position} rotation={[0, rotationY, 0]} userData={{ kind: 'wall-ac' }}>
      <mesh>
        <boxGeometry args={size} />
        <meshStandardMaterial color={draft ? '#f5d0fe' : '#f2f4f8'} emissive={dragging ? GHOST : '#000000'} emissiveIntensity={dragging ? 0.5 : 0} />
      </mesh>
      <mesh position={[0, -size[1] / 2 + 0.03, size[2] / 2 + 0.002]}>
        <boxGeometry args={[size[0] * 0.8, 0.03, 0.01]} />
        <meshStandardMaterial color="#2b3040" />
      </mesh>
      {(draft || sel) && (
        <lineSegments geometry={edges}>
          <lineBasicMaterial color={sel ? SELECT : GHOST} />
        </lineSegments>
      )}
    </group>
  );
}

const AC_HALF = 0.45; // half of the 0.9 m cassette outline

// Where a ceiling cassette (and its label) is drawn: fully inside the room, like a sensor — an AC saved on / past a wall would
// otherwise stick out of the room box and its label sit outside. A wall AC is flush with its wall, so it is not moved.
export function ceilingAcPos(room, a, drag = null) {
  const dragging = drag?.kind === 'ac' && drag.id === a.id;
  return {
    x: clampPin(dragging ? drag.x_m : a.x_m, AC_HALF, room.width_m),
    z: clampPin(dragging ? drag.y_m : a.y_m, AC_HALF, room.depth_m),
  };
}

// One ceiling cassette per AC from the data. Draft (unsaved) units are tinted and outlined in the ghost colour.
function AcUnits3D({ room, acUnits, drag, selected }) {
  const y = acHeight(room);
  const edges = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(0.9, 0.24, 0.9)), []);
  return acUnits.map((a) => {
    const dragging = drag?.kind === 'ac' && drag.id === a.id;
    const sel = selected?.kind === 'ac' && selected.id === a.id;
    if (isWallAc(a)) return <WallAc3D key={`acm-${a.id}`} ac={dragging ? dragPos(room, a, drag) : a} draft={a.draft} dragging={dragging} sel={sel} />;
    const { x, z } = ceilingAcPos(room, a, drag);
    return (
      <group key={`acm-${a.id}`} position={[x, y, z]}>
        <mesh>
          <boxGeometry args={[0.84, 0.2, 0.84]} />
          <meshStandardMaterial color={a.draft ? '#f5d0fe' : '#f2f4f8'} emissive={dragging ? GHOST : '#000000'} emissiveIntensity={dragging ? 0.5 : 0} />
        </mesh>
        <mesh position={[0, -0.105, 0]}>
          <boxGeometry args={[0.46, 0.012, 0.46]} />
          <meshStandardMaterial color="#2b3040" />
        </mesh>
        {(a.draft || sel) && (
          <lineSegments geometry={edges}>
            <lineBasicMaterial color={sel ? SELECT : GHOST} />
          </lineSegments>
        )}
      </group>
    );
  });
}

// Compact (phone) sensor label: the first 6 characters of the name, so it can be matched to its card.
export const shortName = (name) => [...String(name ?? '')].slice(0, 6).join('');

// 'AC-1 ~24.2 °C' — AC units have no sensor, so their value is always an estimate (never a confidence %).
export function acLabelText(a) {
  return `${a.code} ${acEstimateText(a)}`;
}

// drei <Html> re-creates its React root whenever its DOM target changes, and r3f swaps the default target
// (canvas parent -> events.connected) right after mount. The deferred unmount of the old root then wipes the
// first label (AC-1 went blank). A fixed portal keeps the target stable so every label mounts exactly once.
// `compact` (phones): labels are shortened (AC: code, sensor: value) so they do not pile up; the cards list has the rest.
function Pins({ room, acUnits, sensors, portal, drag, movable, selected, compact = false }) {
  const h = room.height_m ?? 3;
  return (
    <>
      {acUnits.map((a) => {
        const dragging = drag?.kind === 'ac' && drag.id === a.id;
        const sel = selected?.kind === 'ac' && selected.id === a.id;
        const at = dragging && isWallAc(a) ? dragPos(room, a, drag) : null;
        const labelY = isWallAc(a) ? (a.mount_height_m ?? 2.2) + 0.35 : h - 0.35;
        const ceil = isWallAc(a) ? null : ceilingAcPos(room, a, drag);
        return (
          <Html key={`ac-${a.id}`} portal={portal} position={[at ? at.x_m : ceil ? ceil.x : a.x_m, labelY, at ? at.y_m : ceil ? ceil.z : a.y_m]} center>
            <div style={labelStyle(a.draft, sel, compact)} data-testid="ac-label-3d" data-label3d="" title={ESTIMATE_NOTE}>
              {compact ? (
                a.code
              ) : (
                <>
                  <span data-full="">{acLabelText(a)}</span>
                  <span data-short="" style={{ display: 'none' }}>{a.code}</span>
                </>
              )}
              {a.draft ? DRAFT_TAG : ''}
            </div>
          </Html>
        );
      })}
      {sensors
        .filter((s) => s.x_m != null && s.y_m != null)
        .map((s) => {
          const out = s.online && s.inRange === false;
          const dragging = drag?.kind === 'sensor' && drag.id === s.sensorId;
          const sel = selected?.kind === 'sensor' && selected.id === s.sensorId;
          // a sensor saved on / past a wall is drawn fully inside the room (its sphere is not cut by the wall)
          const r = movable ? 0.2 : 0.15;
          const x = clampPin(dragging ? drag.x_m : s.x_m, r, room.width_m);
          const y = clampPin(dragging ? drag.y_m : s.y_m, r, room.depth_m);
          return (
            <group key={`s-${s.sensorId}`} position={metresToWorld(x, y, SENSOR_HEIGHT)}>
              <mesh>
                <sphereGeometry args={[movable ? 0.2 : 0.15, 16, 16]} />
                <meshStandardMaterial
                  color={sensorFill(s)}
                  emissive={dragging || s.draft ? GHOST : sel ? SELECT : '#000000'}
                  emissiveIntensity={dragging ? 0.6 : s.draft || sel ? 0.35 : 0}
                />
              </mesh>
              {movable && (
                // stem down to the floor so it is clear where on the floor the sensor stands
                <mesh position={[0, -SENSOR_HEIGHT / 2, 0]}>
                  <cylinderGeometry args={[0.015, 0.015, SENSOR_HEIGHT, 6]} />
                  <meshBasicMaterial color="#334155" />
                </mesh>
              )}
              <Html portal={portal} center position={[0, 0.3, 0]}>
                <div style={labelStyle(s.draft, sel, compact)} className={out ? 'animate-blink' : undefined} data-testid="sensor-label-3d" data-label3d="">
                  {compact ? (
                    `${shortName(s.name)} ${sensorValueText(s)}`
                  ) : (
                    <>
                      <span data-full="">{`${s.name} ${sensorValueText(s)}`}</span>
                      <span data-short="" style={{ display: 'none' }}>{sensorValueText(s)}</span>
                    </>
                  )}
                  {s.draft ? DRAFT_TAG : ''}
                </div>
              </Html>
            </group>
          );
        })}
    </>
  );
}

// Ghost under the cursor while placing / dragging: a ring on the floor plus a faint pin.
function GroundMarker({ pointer, drag, ac = false, room }) {
  if (!pointer) return null;
  const [x, , z] = metresToWorld(pointer.x_m, pointer.y_m);
  const acY = acHeight(room);
  return (
    <group position={[x, 0.05, z]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={10}>
        <ringGeometry args={[0.32, 0.45, 40]} />
        <meshBasicMaterial color={GHOST} transparent opacity={0.95} depthTest={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={10}>
        <circleGeometry args={[0.32, 40]} />
        <meshBasicMaterial color={GHOST} transparent opacity={0.3} depthTest={false} side={THREE.DoubleSide} />
      </mesh>
      {!drag && ac && (
        <>
          <mesh position={[0, (acY - 0.15) / 2, 0]}>
            <cylinderGeometry args={[0.015, 0.015, acY - 0.15, 6]} />
            <meshBasicMaterial color={GHOST} transparent opacity={0.7} />
          </mesh>
          <mesh position={[0, acY - 0.05, 0]}>
            <boxGeometry args={[0.84, 0.2, 0.84]} />
            <meshBasicMaterial color={GHOST} transparent opacity={0.55} />
          </mesh>
        </>
      )}
      {!drag && !ac && (
        <>
          <mesh position={[0, (SENSOR_HEIGHT - 0.05) / 2, 0]}>
            <cylinderGeometry args={[0.015, 0.015, SENSOR_HEIGHT - 0.05, 6]} />
            <meshBasicMaterial color={GHOST} transparent opacity={0.7} />
          </mesh>
          <mesh position={[0, SENSOR_HEIGHT - 0.05, 0]}>
            <sphereGeometry args={[0.17, 16, 16]} />
            <meshBasicMaterial color={GHOST} transparent opacity={0.55} />
          </mesh>
        </>
      )}
    </group>
  );
}

// Feeds DOM pointer events on the 3D container to the floor editor. A capture-phase pointerdown runs before
// OrbitControls sees the event, so grabbing a sensor disables orbiting for the whole drag.
function FloorEditLayer({ editor, container, sensors, acUnits, room, tool, selectable }) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const controls = useThree((s) => s.controls);
  // live readings replace `sensors` every few seconds; read them through a ref so a drag is not reset
  const pinsRef = useRef({ sensors, acs: acUnits, room });
  pinsRef.current = { sensors, acs: acUnits, room };

  useEffect(() => {
    const el = container.current;
    if (!el || (!tool && !selectable)) return undefined;
    const placing = tool === 'place-ac' || tool === 'place-sensor';
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const rayOf = (e) => {
      const p = clientToNdc(gl.domElement.getBoundingClientRect(), e.clientX, e.clientY);
      ndc.set(p.x, p.y);
      raycaster.setFromCamera(ndc, camera);
      return raycaster.ray;
    };
    // a dragged AC follows the cursor on the plane at its own (ceiling) height; everything else uses the floor
    const hitOf = (e) => {
      const ray = rayOf(e);
      if (editor.state.drag?.kind === 'ac') {
        const dragged = pinsRef.current.acs.find((a) => a.id === editor.state.drag.id);
        return rayPlaneHit(ray.origin, ray.direction, isWallAc(dragged) ? (dragged.mount_height_m ?? 2.2) : acHeight(pinsRef.current.room));
      }
      return rayFloorHit(ray.origin, ray.direction);
    };
    const pinAt = (e) => {
      if (placing) return null;
      const { acs, sensors: ss, room: r } = pinsRef.current;
      return pickPinOnRay(rayOf(e), { acs, sensors: ss }, {
        acHeight: acHeight(r), sensorHeight: SENSOR_HEIGHT, acRadius: AC_PICK_RADIUS, sensorRadius: PICK_RADIUS,
      });
    };

    function onDown(e) {
      if (e.button !== 0) return;
      const pin = pinAt(e);
      if (pin && tool === 'move' && editor.startDrag(pin)) {
        if (controls) controls.enabled = false;
        el.style.cursor = 'grabbing';
        return;
      }
      editor.pointerDown(e, selectable ? pin : null);
    }
    function onMove(e) {
      const dragging = !!editor.state.drag;
      if (!dragging && !el.contains(e.target)) return;
      editor.pointerMove(hitOf(e));
      if (!dragging && !placing) el.style.cursor = pinAt(e) ? (tool === 'move' ? 'grab' : 'pointer') : '';
    }
    function onUp(e) {
      const wasDragging = !!editor.state.drag;
      editor.pointerUp(e, hitOf(e));
      if (wasDragging) {
        if (controls) controls.enabled = true;
        el.style.cursor = '';
      }
    }
    function onLeave() {
      editor.leave();
    }

    el.style.cursor = placing ? 'crosshair' : '';
    el.addEventListener('pointerdown', onDown, true);
    el.addEventListener('pointerleave', onLeave);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      el.removeEventListener('pointerdown', onDown, true);
      el.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      el.style.cursor = '';
      if (controls) controls.enabled = true;
      editor.cancel();
    };
  }, [editor, container, tool, selectable, camera, gl, controls]);
  return null;
}

/**
 * 3D floor plan. With `tool` = 'place-sensor' / 'place-ac' a click on the floor calls onPlace({x_m, y_m}); with
 * 'move' a sensor sphere or an AC cassette can be dragged and onMove({kind, id, x_m, y_m}) fires on release.
 * With `selectable`, clicking a pin (when not placing) calls onSelect({kind, id}); `selected` highlights it.
 * onPointer({x_m, y_m} | null) reports the live ghost position; `marker` is the spot of an AC being added.
 */
export default function Plan3D({
  room, acUnits = [], sensors = [], heatmap = null, tMin, tMax, onUnsupported, noDataReason = null,
  tool = null, onPlace, onMove, onPointer, onSelect, selectable = false, selected = null, marker = null, compact = false,
}) {
  const coarse = useMediaQuery(COARSE_QUERY);
  const supported = useMemo(() => hasWebGL(), []);
  const [view, setView] = useState('oblique');
  const [viewNonce, setViewNonce] = useState(0);
  const [edit, setEdit] = useState({ pointer: null, drag: null });
  const overlayRef = useRef(null);
  const mode = pickSceneMode(room);

  const latest = useRef({});
  latest.current = { onPlace, onMove, onPointer, onSelect };
  const editor = useMemo(
    () =>
      createFloorEditor({
        room,
        tool,
        onPlace: (p) => latest.current.onPlace?.(p),
        onMove: (m) => latest.current.onMove?.(m),
        onSelect: (p) => latest.current.onSelect?.(p),
        onChange: (s) => {
          setEdit(s);
          latest.current.onPointer?.(s.pointer);
        },
      }),
    // created once; room/tool are pushed in by the effect below
    [],
  );
  useEffect(() => {
    editor.setOptions({ room, tool });
  }, [editor, room, tool]);

  // every screen size: a 3D label that overlaps one already shown is shortened, then hidden (AC labels win over sensor labels).
  // Labels move with the camera, so re-check on a short timer; a hidden one keeps its box (visibility), so it can come back.
  useEffect(() => {
    if (!supported) return undefined;
    const run = () => hideOverlapping3dLabels(overlayRef.current);
    run();
    const id = setInterval(run, 250);
    return () => clearInterval(id);
  }, [supported]);

  useEffect(() => {
    if (!supported) onUnsupported?.();
  }, [supported, onUnsupported]);

  if (!supported) {
    return <p role="alert" className="rounded bg-amber-50 text-amber-800 p-3">เบราว์เซอร์นี้ไม่รองรับมุมมอง 3D</p>;
  }

  const auto = <AutoScene room={room} />;
  const { position } = cameraFor('oblique', room);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {VIEWS.map(([id, text]) => (
          <button
            key={id}
            type="button"
            aria-pressed={view === id}
            title="คลิกอีกครั้งเพื่อกลับไปมุมนี้"
            onClick={() => {
              setView(id);
              setViewNonce((n) => n + 1);
            }}
            className={`rounded border px-3 py-1 text-sm ${view === id ? 'bg-sky-600 text-white' : 'bg-white'}`}
          >
            {text}
          </button>
        ))}
        <span data-testid="hint-3d" className="text-xs text-slate-500">{hint3d(coarse)}</span>
      </div>
      {/* no text selection while dragging; labels of points outside the view must not spill onto the page */}
      <div ref={overlayRef} style={{ position: 'relative', width: '100%', height: compact ? 360 : 480, overflow: 'hidden', userSelect: 'none', touchAction: 'none' }} className="rounded border border-slate-300 bg-slate-100">
        <Canvas camera={{ position, fov: 45, near: 0.1, far: 200 }}>
          <ambientLight intensity={0.8} />
          <directionalLight position={[room.width_m / 2, 20, room.depth_m + 10]} intensity={0.8} />
          <Suspense fallback={null}>
            <SceneBoundary fallback={auto}>
              {mode === 'glb' && <GlbScene room={room} />}
              {mode === 'co_working' && <CoWorkingScene />}
              {mode === 'auto' && auto}
            </SceneBoundary>
          </Suspense>
          <HeatFloor room={room} heatmap={heatmap} tMin={tMin} tMax={tMax} />
          <AcUnits3D room={room} acUnits={acUnits} drag={edit.drag} selected={selected} />
          <Pins room={room} acUnits={acUnits} sensors={sensors} portal={overlayRef} drag={edit.drag} movable={tool === 'move'} selected={selected} compact={compact} />
          <GroundMarker pointer={marker ?? edit.pointer} drag={marker ? null : edit.drag} ac={!!marker || tool === 'place-ac'} room={room} />
          <OrbitControls makeDefault />
          <CameraRig view={view} room={room} nonce={viewNonce} />
          <FloorEditLayer editor={editor} container={overlayRef} sensors={sensors} acUnits={acUnits} room={room} tool={tool} selectable={selectable} />
        </Canvas>
      </div>
    </div>
  );
}
