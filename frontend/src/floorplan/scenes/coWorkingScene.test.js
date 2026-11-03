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
