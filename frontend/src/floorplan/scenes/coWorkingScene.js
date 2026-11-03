// Built-in ITSC Corner Co-Working scene (23.88 x 6.31 x 3.2 m).
// Same coordinates as the backend: x = 0..width from the left, z = y_m from the entrance side,
// y = up, room corner at (0,0,0). Pure geometry: no renderer, labels, HUD, heatmap or auto-rotation.
//
// NOTE: the layout of furniture below is a procedural stand-in built from the room dimensions and the
// AC positions in the spec. It still has to be reconciled with the original three.js model file
// ("ITSC Corner โมเดล 3D 360°") — see the ledger ruling for Task 21.

export const ROOM = { width: 23.88, depth: 6.31, height: 3.2 };
export const AC_X = [2.985, 8.955, 14.925, 20.895];
export const AC_Z = 3.155;

export function buildCoWorkingScene(THREE) {
  const { width: W, depth: D, height: H } = ROOM;
  const root = new THREE.Group();
  root.name = 'co-working';

  const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...extra });
  const wall = mat('#e5e7eb');
  const wood = mat('#b08968');
  const dark = mat('#334155');
  const glass = mat('#93c5fd', { transparent: true, opacity: 0.2, roughness: 0.1 });

  function box(name, w, h, d, material, x, y, z, parent = root) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    m.name = name;
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }

  // Floor and walls (all inside the room footprint).
  box('floor', W, 0.05, D, mat('#cbd5e1'), W / 2, -0.025, D / 2);
  const T = 0.1;
  box('wall-back', W, H, T, wall, W / 2, H / 2, D - T / 2);
  box('wall-left', T, H, D, wall, T / 2, H / 2, D / 2);
  box('wall-right', T, H, D, wall, W - T / 2, H / 2, D / 2);

  // Entrance side (z = 0): glass wall with a door.
  const glassWall = new THREE.Group();
  glassWall.name = 'glass-wall';
  box('glass-panel', W - 2.4, H, 0.04, glass, 1.2 + (W - 2.4) / 2 + 1.1, H / 2, 0.02, glassWall);
  root.add(glassWall);
  const door = new THREE.Group();
  door.name = 'door';
  box('door-leaf', 1.1, 2.2, 0.05, mat('#60a5fa', { transparent: true, opacity: 0.5 }), 1.75, 1.1, 0.025, door);
  root.add(door);

  // Service counter and booth along the back wall.
  const counter = new THREE.Group();
  counter.name = 'counter';
  box('counter-top', 4.6, 0.95, 0.7, wood, 2.6, 0.475, D - 0.6, counter);
  root.add(counter);
  const booth = new THREE.Group();
  booth.name = 'booth';
  box('booth-body', 2.0, 2.2, 1.0, mat('#a78bfa'), 7.0, 1.1, D - 0.65, booth);
  root.add(booth);

  // UPS room in the right-hand corner.
  const ups = new THREE.Group();
  ups.name = 'ups-room';
  box('ups-box', 2.4, 2.6, 2.0, mat('#94a3b8'), W - 1.3, 1.3, D - 1.1, ups);
  root.add(ups);

  // Nine computers on the long desk along the back wall.
  box('long-desk', 9.6, 0.05, 0.7, wood, 14.2, 0.75, D - 0.55);
  for (let i = 0; i < 9; i += 1) {
    const pc = new THREE.Group();
    pc.name = `pc-${i + 1}`;
    box('monitor', 0.5, 0.32, 0.04, dark, 9.9 + i * 1.05, 1.05, D - 0.7, pc);
    box('tower', 0.18, 0.4, 0.4, dark, 10.2 + i * 1.05, 0.95, D - 0.5, pc);
    root.add(pc);
  }

  // V-shaped desk and centre counter.
  const v = new THREE.Group();
  v.name = 'v-desk';
  const left = box('v-left', 2.4, 0.05, 0.7, wood, 11.0, 0.75, 1.6, v);
  left.rotation.y = Math.PI / 8;
  const right = box('v-right', 2.4, 0.05, 0.7, wood, 12.9, 0.75, 1.6, v);
  right.rotation.y = -Math.PI / 8;
  root.add(v);
  const center = new THREE.Group();
  center.name = 'center-counter';
  box('center-top', 3.0, 0.95, 0.8, wood, 12.0, 0.475, 3.6, center);
  root.add(center);

  // Three tables.
  [[4.2, 1.8], [17.0, 1.8], [20.2, 1.8]].forEach(([x, z], i) => {
    const t = new THREE.Group();
    t.name = `table-${i + 1}`;
    box('tabletop', 1.6, 0.05, 0.9, wood, x, 0.75, z, t);
    box('tableleg', 0.1, 0.75, 0.1, dark, x, 0.375, z, t);
    root.add(t);
  });

  // Four 4-way ceiling cassettes on the centre line.
  AC_X.forEach((x, i) => {
    box(`ac-${i + 1}`, 0.84, 0.2, 0.84, mat('#f8fafc'), x, H - 0.1, AC_Z);
  });

  return root;
}
