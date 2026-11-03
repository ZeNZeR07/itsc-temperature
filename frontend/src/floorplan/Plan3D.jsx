import { Component, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useThree } from '@react-three/fiber';
import { Html, OrbitControls, useGLTF } from '@react-three/drei';
import { formatTemp } from '../lib/format.js';
import { gridToCanvas } from './heatColor.js';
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

const VIEWS = [
  ['oblique', 'มุมเฉียง'],
  ['top', 'มุมบน'],
  ['front', 'ด้านหน้า'],
];

function cameraFor(view, room) {
  const w = room.width_m;
  const d = room.depth_m;
  const h = room.height_m ?? 3;
  const target = [w / 2, h / 3, d / 2];
  if (view === 'top') return { position: [w / 2, Math.max(w, d) * 1.1, d / 2 + 0.01], target };
  if (view === 'front') return { position: [w / 2, 1.6, -Math.max(w * 0.5, 6)], target };
  return { position: [w * 0.5, h * 3.2, -d * 1.6], target };
}

function CameraRig({ view, room }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls);
  useEffect(() => {
    const { position, target } = cameraFor(view, room);
    camera.position.set(...position);
    camera.lookAt(...target);
    if (controls) {
      controls.target.set(...target);
      controls.update();
    }
  }, [view, room, camera, controls]);
  return null;
}

function AutoScene({ room, acUnits }) {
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
      {acUnits.map((a) => (
        <mesh key={a.id} position={[a.x_m, h - 0.1, a.y_m]}>
          <boxGeometry args={[0.84, 0.2, 0.84]} />
          <meshStandardMaterial color="#f8fafc" />
        </mesh>
      ))}
    </group>
  );
}

function CoWorkingScene() {
  const group = useMemo(() => buildCoWorkingScene(THREE), []);
  return <primitive object={group} />;
}

function GlbScene({ room }) {
  const { scene } = useGLTF(`/api/rooms/${room.id}/model3d`);
  const cloned = useMemo(() => scene.clone(true), [scene]);
  return (
    <primitive
      object={cloned}
      scale={room.model3d_scale ?? 1}
      rotation={[0, ((room.model3d_rotation_y ?? 0) * Math.PI) / 180, 0]}
      position={[room.model3d_offset_x ?? 0, 0, room.model3d_offset_z ?? 0]}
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

const label = { fontSize: 12, background: 'rgba(255,255,255,.85)', padding: '1px 4px', borderRadius: 4, whiteSpace: 'nowrap', pointerEvents: 'none' };

// drei <Html> re-creates its React root whenever its DOM target changes, and r3f swaps the default target
// (canvas parent -> events.connected) right after mount. The deferred unmount of the old root then wipes the
// first label (AC-1 went blank). A fixed portal keeps the target stable so every label mounts exactly once.
function Pins({ room, acUnits, sensors, portal }) {
  const h = room.height_m ?? 3;
  return (
    <>
      {acUnits.map((a) => (
        <Html key={`ac-${a.id}`} portal={portal} position={[a.x_m, h - 0.35, a.y_m]} center>
          <div style={label}>
            {a.code} {a.est_temp != null ? `${formatTemp(a.est_temp)} (${Math.round((a.confidence ?? 0) * 100)}%)` : 'ไม่มีข้อมูล'}
          </div>
        </Html>
      ))}
      {sensors
        .filter((s) => s.x_m != null && s.y_m != null)
        .map((s) => {
          const out = s.online && s.inRange === false;
          return (
            <group key={`s-${s.sensorId}`} position={[s.x_m, 1.2, s.y_m]}>
              <mesh>
                <sphereGeometry args={[0.15, 16, 16]} />
                <meshStandardMaterial color={!s.online ? '#94a3b8' : out ? '#dc2626' : '#16a34a'} />
              </mesh>
              <Html portal={portal} center position={[0, 0.3, 0]}>
                <div style={label} className={out ? 'animate-blink' : undefined}>
                  {s.name} {s.online ? formatTemp(s.temp ?? null) : 'ออฟไลน์'}
                </div>
              </Html>
            </group>
          );
        })}
    </>
  );
}

export default function Plan3D({ room, acUnits = [], sensors = [], heatmap = null, tMin, tMax, onUnsupported }) {
  const supported = useMemo(() => hasWebGL(), []);
  const [view, setView] = useState('oblique');
  const overlayRef = useRef(null);
  const mode = pickSceneMode(room);

  useEffect(() => {
    if (!supported) onUnsupported?.();
  }, [supported, onUnsupported]);

  if (!supported) {
    return <p role="alert" className="rounded bg-amber-50 text-amber-800 p-3">เบราว์เซอร์นี้ไม่รองรับมุมมอง 3D</p>;
  }

  const auto = <AutoScene room={room} acUnits={acUnits} />;
  const { position } = cameraFor('oblique', room);
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        {VIEWS.map(([id, text]) => (
          <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)} className={`rounded border px-3 py-1 text-sm ${view === id ? 'bg-sky-600 text-white' : 'bg-white'}`}>
            {text}
          </button>
        ))}
      </div>
      <div ref={overlayRef} style={{ position: 'relative', width: '100%', height: 480 }} className="rounded border border-slate-300 bg-slate-100">
        <Canvas camera={{ position, fov: 45, near: 0.1, far: 200 }}>
          <ambientLight intensity={0.8} />
          <directionalLight position={[10, 20, -5]} intensity={0.8} />
          <Suspense fallback={null}>
            <SceneBoundary fallback={auto}>
              {mode === 'glb' && <GlbScene room={room} />}
              {mode === 'co_working' && <CoWorkingScene />}
              {mode === 'auto' && auto}
            </SceneBoundary>
          </Suspense>
          <HeatFloor room={room} heatmap={heatmap} tMin={tMin} tMax={tMax} />
          <Pins room={room} acUnits={acUnits} sensors={sensors} portal={overlayRef} />
          <OrbitControls makeDefault />
          <CameraRig view={view} room={room} />
        </Canvas>
      </div>
    </div>
  );
}
