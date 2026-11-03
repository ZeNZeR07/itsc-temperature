// Built-in ITSC Corner Co-Working scene (23.88 x 6.31 x 3.2 m, plan A-02).
// Ported from the user's three.js r128 model (docs/reference/itsc-corner-coworking-3d.html).
// Coordinates match the backend: x = 0..width from the left, z = y_m from the entrance (glass) side,
// y = up, room corner at (0,0,0). The original model was centred on the room; here that centring
// offset is removed. Pure geometry only: no renderer, labels, HUD, heatmap texture or auto-rotation.

export const ROOM = { width: 23.88, depth: 6.31, height: 3.2 };
export const AC_X = [2.985, 8.955, 14.925, 20.895];
export const AC_Z = 3.155;

const BLK = 0x1b1e29;
const WOOD = 0xd9b27c;
const OLV = 0x7d8a3c;
const MINT = 0x9fd3a8;
const WHT = 0xf4f6fa;
const METAL = 0x555b6b;
const DARK = 0x15171f;

// `acUnits: false` leaves out the four ceiling cassettes, for callers that draw ACs from the database instead.
export function buildCoWorkingScene(THREE, { acUnits = true } = {}) {
  const { width: W, depth: D, height: H } = ROOM;
  const root = new THREE.Group();
  root.name = 'co-working';

  const mats = new Map();
  const mat = (color, opts = {}) => {
    const key = `${color}${JSON.stringify(opts)}`;
    if (!mats.has(key)) {
      mats.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.7, ...opts }));
    }
    return mats.get(key);
  };

  const group = (name, parent = root, x = 0, y = 0, z = 0, rotY = 0) => {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    parent.add(g);
    return g;
  };

  // Box with centre (x, z) and its base on height y, like the original model's box().
  function box(w, h, d, color, x, y, z, parent = root, opts) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color, opts));
    m.position.set(x, y + h / 2, z);
    parent.add(m);
    return m;
  }

  function cyl(r, h, color, x, y, z, parent = root) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 28), mat(color));
    m.position.set(x, y + h / 2, z);
    parent.add(m);
    return m;
  }

  function chair(x, z, angle, parent = root, color = BLK) {
    const g = group('chair', parent, x, 0, z, angle);
    box(0.42, 0.06, 0.42, color, 0, 0.45, 0, g);
    box(0.42, 0.42, 0.05, color, 0, 0.51, -0.2, g);
    cyl(0.04, 0.45, METAL, 0, 0, 0, g);
  }

  function stool(x, z, parent = root) {
    cyl(0.2, 0.05, BLK, x, 0.68, z, parent);
    cyl(0.03, 0.68, METAL, x, 0, z, parent);
  }

  function monitor(parent, x, y, z, angle) {
    const g = group('monitor', parent, x, y, z, angle);
    box(0.5, 0.3, 0.03, 0x0d1020, 0, 0.1, 0, g);
    box(0.44, 0.24, 0.01, 0x2a6df0, 0, 0.13, 0.02, g, { emissive: 0x1b4fc4, emissiveIntensity: 0.7 });
    box(0.08, 0.1, 0.08, 0x0d1020, 0, 0, -0.02, g);
  }

  // Floor slab (kept inside the room footprint).
  box(W, 0.15, D, 0x16226a, W / 2, -0.15, D / 2);

  // Entrance side (z = 0): glass wall with a two-pane glass door; back and right walls are glass too.
  const glassMat = mat(0x9fb4ff, { transparent: true, opacity: 0.13, side: THREE.DoubleSide, roughness: 0.1 });
  const pane = (x0, x1, z, parent, material) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, H, 0.05), material || glassMat);
    m.position.set((x0 + x1) / 2, H / 2, z);
    parent.add(m);
  };
  const glassWall = group('glass-wall');
  pane(0, 9.618, 0, glassWall);
  pane(13.941, W, 0, glassWall);
  pane(0, W, D, glassWall);
  const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(0.05, H, D), glassMat);
  sideGlass.position.set(W, H / 2, D / 2);
  glassWall.add(sideGlass);
  box(0.1, H, D, 0xc8cff0, 0, 0, D / 2, glassWall, { transparent: true, opacity: 0.35 });

  const door = group('door');
  const doorMat = mat(0xbfe3ff, { transparent: true, opacity: 0.3 });
  pane(9.618, 11.78, 0, door, doorMat);
  pane(11.78, 13.941, 0, door, doorMat);
  box(4.32, 0.1, 0.08, 0x9aa3b8, 11.78, 2.3, 0, door);
  box(0.06, 2.3, 0.08, 0x9aa3b8, 11.78, 0, 0, door);
  box(1.8, 0.02, 0.9, 0x323848, 11.78, 0, 0.7, door); // door mat

  // Entrance-side counter with 9 seats, and the glass-side bar with 7 stools.
  const counter = group('counter');
  box(7.2, 0.75, 0.5, WOOD, 3.85, 0, 0.3, counter);
  for (let i = 0; i < 9; i += 1) {
    chair(0.6 + i * 0.84, 1.0, Math.PI, counter);
    box(0.8, 0.03, 0.12, DARK, 0.6 + i * 0.84, 0.75, 0.3, counter);
  }
  const bar = group('bar');
  box(7.5, 1.05, 0.5, WOOD, 19.7, 0, 0.3, bar);
  for (let i = 0; i < 7; i += 1) stool(16.5 + i * 1.0, 1.0, bar);

  // Four booths: two on each long wall.
  const booths = group('booth');
  function booth(index, x0, w, d, dir) {
    const g = group(`booth-${index}`, booths);
    const z0 = dir > 0 ? 0 : D - d;
    const bz = dir > 0 ? 0.05 : D - 0.05;
    const sz = z0 + d / 2;
    box(w, 1.9, 0.1, OLV, x0 + w / 2, 0, bz, g);
    box(0.1, 1.9, d, OLV, x0 + 0.05, 0, sz, g);
    box(0.1, 1.9, d, OLV, x0 + w - 0.05, 0, sz, g);
    box(w - 0.2, 1.9, 0.04, 0xd8b87e, x0 + w / 2, 0, bz + dir * 0.07, g);
    box(0.5, 0.45, d * 0.62, MINT, x0 + 0.4, 0, sz, g);
    box(0.5, 0.45, d * 0.62, MINT, x0 + w - 0.4, 0, sz, g);
    box(0.6, 0.04, 0.6, WOOD, x0 + w / 2, 0.74, sz, g);
    cyl(0.04, 0.74, METAL, x0 + w / 2, 0, sz, g);
  }
  booth(1, 7.65, 1.968, 1.6, 1);
  booth(2, 13.941, 1.968, 1.6, 1);
  booth(3, 7.6, 2.1, 1.6, -1);
  booth(4, 14.18, 2.1, 1.6, -1);

  // UPS room in the back-left corner.
  const ups = group('ups-room');
  box(1.6, 2.6, 2.9, 0xb9c0d0, 0.8, 0, D - 1.45, ups);
  box(0.8, 2.1, 0.04, 0x7a8296, 0.8, 0, D - 2.9, ups);
  box(0.06, 0.2, 0.06, 0xe8eefc, 1.15, 1.0, D - 2.9, ups);

  // Back counter with nine PCs (pc-1..pc-9) and their chairs.
  const pcCounter = group('back-counter');
  box(5.95, 0.75, 0.6, WOOD, 4.6, 0, D - 0.35, pcCounter);
  for (let i = 0; i < 9; i += 1) {
    const x = 1.95 + i * 0.675;
    chair(x, D - 1.1, 0, pcCounter);
    const pc = group(`pc-${i + 1}`);
    monitor(pc, x, 0.75, D - 0.5, Math.PI);
  }

  // V-shaped desk: two angled arms with chairs on both sides, plus a pouf and a sofa.
  const vDesk = group('v-desk');
  function arm(name, x1, z1, x2, z2) {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const g = group(name, vDesk, (x1 + x2) / 2, 0, (z1 + z2) / 2, Math.atan2(dx, dz));
    box(1.2, 0.75, len, WOOD, 0, 0, 0, g);
    box(0.08, 0.03, len - 0.4, DARK, 0, 0.75, 0, g);
    for (const s of [-1, 1]) {
      for (const o of [-0.95, 0, 0.95]) chair(s * 0.95, (o * len) / 3, (-s * Math.PI) / 2, g);
    }
  }
  arm('v-arm-1', 2.7, 2.55, 5.2, 4.3);
  arm('v-arm-2', 5.95, 4.3, 8.2, 2.5);
  cyl(0.35, 0.7, WOOD, 5.55, 0, 4.7, vDesk);
  cyl(0.3, 0.45, 0xcfd8c4, 1.55, 0, 3.6, vDesk);
  const sofa = group('sofa', vDesk, 1.9, 0, 2.0, 0.75);
  box(2.2, 0.45, 0.85, 0x7fae82, 0, 0, 0, sofa);
  box(2.2, 0.5, 0.15, 0x6a9a6e, 0, 0.45, -0.4, sofa);

  // Centre counter: two round counters with white columns, a bar and four stools.
  const centre = group('center-counter');
  for (const cx of [9.9, 13.64]) {
    cyl(0.65, 0.95, WOOD, cx, 0, 3.5, centre);
    cyl(0.27, H, WHT, cx, 0, 3.5, centre);
    for (let k = 0; k < 4; k += 1) {
      const th = Math.PI / 4 + (k * Math.PI) / 2;
      chair(cx + 1.15 * Math.sin(th), 3.5 + 1.15 * Math.cos(th), th + Math.PI, centre, 0xc9b39a);
    }
  }
  box(3.74, 0.95, 0.7, WOOD, 11.77, 0, 3.7, centre);
  for (let i = 0; i < 4; i += 1) stool(10.65 + i * 0.75, 4.4, centre);

  // Three tables with power strips and six chairs each.
  [17.6, 20.0, 22.4].forEach((cx, i) => {
    const t = group(`table-${i + 1}`, root, cx, 0, 4.8);
    box(1.05, 0.75, 1.8, WHT, 0, 0, 0, t);
    box(0.1, 0.03, 1.6, DARK, 0, 0.75, 0, t);
    for (const s of [-1, 1]) {
      for (const o of [-0.55, 0, 0.55]) chair(s * 0.8, o, -s * Math.PI / 2, t, 0x4b5a7a);
    }
  });

  // Four 4-way ceiling cassettes on the room centre line, equally spaced.
  if (acUnits) AC_X.forEach((x, i) => {
    const g = group(`ac-${i + 1}`, root, x, 0, AC_Z);
    box(0.84, 0.2, 0.84, 0xf2f4f8, 0, H - 0.2, 0, g);
    box(0.92, 0.04, 0.92, 0xe3e7ee, 0, H - 0.24, 0, g);
    box(0.46, 0.012, 0.46, 0x2b3040, 0, H - 0.252, 0, g);
    for (const s of [-1, 1]) {
      box(0.62, 0.012, 0.06, 0x2b3040, 0, H - 0.252, s * 0.34, g);
      box(0.06, 0.012, 0.62, 0x2b3040, s * 0.34, H - 0.252, 0, g);
    }
  });

  return root;
}
