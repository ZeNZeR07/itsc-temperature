import { test, expect, describe } from 'vitest';
import * as THREE from 'three';
import { cameraFor, VIEWS } from './camera3d.js';

const room = { width_m: 23.88, depth_m: 6.31, height_m: 3.2 };

function project(view, [x, y, z]) {
  const { position, target } = cameraFor(view, room);
  const cam = new THREE.PerspectiveCamera(45, 2, 0.1, 200);
  cam.position.set(...position);
  cam.lookAt(...target);
  cam.updateMatrixWorld();
  return new THREE.Vector3(x, y, z).project(cam);
}

describe.each(VIEWS.map(([id]) => id))('view %s keeps the 2D orientation', (view) => {
  test('AC-1 (small x) is on the left of AC-4, like in 2D', () => {
    const ac1 = project(view, [2.985, 3, 3.155]);
    const ac4 = project(view, [20.895, 3, 3.155]);
    expect(ac1.x).toBeLessThan(ac4.x);
  });

  test('the room centre is in front of the camera', () => {
    const c = project(view, [room.width_m / 2, 0, room.depth_m / 2]);
    expect(Math.abs(c.z)).toBeLessThan(1);
  });
});

test.each(['oblique', 'top'])('%s: y_m = 0 (top edge in 2D) is drawn above y_m = depth', (view) => {
  const top = project(view, [12, 0, 0]);
  const bottom = project(view, [12, 0, room.depth_m]);
  expect(top.y).toBeGreaterThan(bottom.y);
});

test('views have Thai labels', () => {
  expect(VIEWS.map(([, label]) => label)).toEqual(['มุมเฉียง', 'มุมบน', 'ด้านหน้า']);
});
