import { test, expect } from 'vitest';
import * as THREE from 'three';
import { buildCoWorkingScene } from './coWorkingScene.js';

const SEED_X = [2.985, 8.955, 14.925, 20.895];

test('has ac-1..ac-4 at the seeded x positions (±0.01) on the centre line', () => {
  const g = buildCoWorkingScene(THREE);
  SEED_X.forEach((x, i) => {
    const ac = g.getObjectByName(`ac-${i + 1}`);
    expect(ac, `ac-${i + 1}`).toBeTruthy();
    const p = new THREE.Vector3();
    ac.getWorldPosition(p);
    expect(Math.abs(p.x - x)).toBeLessThan(0.01);
    expect(Math.abs(p.z - 3.155)).toBeLessThan(0.01);
  });
});

test('bounding box matches the room: 23.88 wide, 6.31 deep (±0.3), corner at origin', () => {
  const g = buildCoWorkingScene(THREE);
  const box = new THREE.Box3().setFromObject(g);
  expect(Math.abs(box.max.x - box.min.x - 23.88)).toBeLessThan(0.3);
  expect(Math.abs(box.max.z - box.min.z - 6.31)).toBeLessThan(0.3);
  expect(Math.abs(box.min.x)).toBeLessThan(0.3);
  expect(Math.abs(box.min.z)).toBeLessThan(0.3);
});

test('contains the named furniture groups from the original model', () => {
  const g = buildCoWorkingScene(THREE);
  for (const name of ['glass-wall', 'door', 'counter', 'booth', 'ups-room', 'v-desk', 'center-counter']) {
    expect(g.getObjectByName(name), name).toBeTruthy();
  }
  const pcs = [];
  g.traverse((o) => o.name.startsWith('pc-') && pcs.push(o));
  expect(pcs).toHaveLength(9);
  const tables = [];
  g.traverse((o) => o.name.startsWith('table-') && tables.push(o));
  expect(tables).toHaveLength(3);
});

test('AC cassettes hang under the 3.2 m ceiling', () => {
  const g = buildCoWorkingScene(THREE);
  const box = new THREE.Box3().setFromObject(g.getObjectByName('ac-1'));
  expect(box.max.y).toBeLessThanOrEqual(3.2 + 0.001);
  expect(box.min.y).toBeGreaterThan(2.8);
});

const worldPos = (o) => o.getWorldPosition(new THREE.Vector3());
const centreOf = (o) => new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());

test('door sits in the glass entrance wall at z=0, centred between the two door panes', () => {
  const g = buildCoWorkingScene(THREE);
  const b = new THREE.Box3().setFromObject(g.getObjectByName('door'));
  expect(b.min.z).toBeLessThan(0.1);
  expect((b.min.x + b.max.x) / 2).toBeCloseTo(11.78, 1);
});

test('has four booths, two on each long wall', () => {
  const g = buildCoWorkingScene(THREE);
  const zs = [1, 2, 3, 4].map((i) => {
    const b = g.getObjectByName(`booth-${i}`);
    expect(b, `booth-${i}`).toBeTruthy();
    return centreOf(b).z;
  });
  expect(zs.filter((z) => z < 3.155)).toHaveLength(2);
  expect(zs.filter((z) => z > 3.155)).toHaveLength(2);
});

test('9 PCs are spaced along the back counter (z near 5.8) in order', () => {
  const g = buildCoWorkingScene(THREE);
  const xs = [];
  for (let i = 1; i <= 9; i += 1) {
    const c = centreOf(g.getObjectByName(`pc-${i}`));
    expect(c.z).toBeGreaterThan(5.4);
    xs.push(c.x);
  }
  expect(xs).toEqual([...xs].sort((a, b) => a - b));
  expect(xs[0]).toBeCloseTo(1.95, 1);
});

test('v-desk is two angled arms forming a V', () => {
  const g = buildCoWorkingScene(THREE);
  const arms = g.getObjectByName('v-desk').children.filter((c) => c.name.startsWith('v-arm'));
  expect(arms).toHaveLength(2);
  expect(arms[0].rotation.y).not.toBeCloseTo(arms[1].rotation.y, 1);
  // the arms meet at the bottom of the V: the arms' far ends are higher up in z than the join
  const [a, b] = arms.map((m) => new THREE.Box3().setFromObject(m));
  expect(Math.abs(a.max.z - b.max.z)).toBeLessThan(0.7);
});

test('three tables on the right-hand side', () => {
  const g = buildCoWorkingScene(THREE);
  [17.6, 20.0, 22.4].forEach((x, i) => {
    expect(worldPos(g.getObjectByName(`table-${i + 1}`)).x).toBeCloseTo(x, 1);
  });
});

test('drops the fake heatmap: no textured materials', () => {
  const g = buildCoWorkingScene(THREE);
  g.traverse((o) => {
    if (o.material) expect(o.material.map ?? null).toBeNull();
  });
});

test('{ acUnits: false } leaves the AC cassettes out (Plan3D draws ACs from the data so they can be moved)', () => {
  const g = buildCoWorkingScene(THREE, { acUnits: false });
  for (let i = 1; i <= 4; i += 1) expect(g.getObjectByName(`ac-${i}`)).toBeUndefined();
  expect(g.getObjectByName('glass-wall')).toBeTruthy();
});
