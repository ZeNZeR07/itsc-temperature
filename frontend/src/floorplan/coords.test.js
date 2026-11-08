import { test, expect, describe } from 'vitest';
import {
  round2, clampToRoom, pixelToMetres, clientToNdc, rayFloorHit, floorHitToMetres, isNearRoom, isClick, metresToWorld, pickSensorOnRay,
  rayPlaneHit, pickPinOnRay,
} from './coords.js';

const room = { width_m: 23.88, depth_m: 6.31 };

describe('round2 / clampToRoom', () => {
  test('round2 rounds to 2 decimals', () => {
    expect(round2(11.944)).toBe(11.94);
    expect(round2(3.155)).toBe(3.16);
    expect(round2(1.005)).toBe(1.01); // binary float trap: 1.005 * 100 = 100.49999...
  });

  test('clampToRoom keeps points inside the room and rounds them', () => {
    expect(clampToRoom(room, 11.944, 3.1549)).toEqual({ x_m: 11.94, y_m: 3.15 });
    expect(clampToRoom(room, -2, 9)).toEqual({ x_m: 0, y_m: 6.31 });
    expect(clampToRoom(room, 30, -0.5)).toEqual({ x_m: 23.88, y_m: 0 });
  });
});

describe('2D: pixelToMetres', () => {
  const rect = { left: 0, top: 0, width: 955, height: 252.4 };

  test('centre of a 955px wide plan is 11.94 m', () => {
    expect(pixelToMetres(room, rect, 477.5, 126.2)).toEqual({ x_m: 11.94, y_m: 3.16 });
  });

  test('takes the element offset into account and clamps outside clicks', () => {
    const shifted = { left: 100, top: 50, width: 955, height: 252.4 };
    expect(pixelToMetres(room, shifted, 100, 50)).toEqual({ x_m: 0, y_m: 0 });
    expect(pixelToMetres(room, shifted, 5000, 5000)).toEqual({ x_m: 23.88, y_m: 6.31 });
  });
});

describe('3D: ray -> floor -> metres', () => {
  test('clientToNdc maps the canvas rectangle to -1..1 with y up', () => {
    const rect = { left: 10, top: 20, width: 200, height: 100 };
    expect(clientToNdc(rect, 110, 70)).toEqual({ x: 0, y: 0 });
    expect(clientToNdc(rect, 10, 20)).toEqual({ x: -1, y: 1 });
    expect(clientToNdc(rect, 210, 120)).toEqual({ x: 1, y: -1 });
  });

  test('rayFloorHit intersects the y = 0 plane', () => {
    const hit = rayFloorHit({ x: 5, y: 10, z: 10 }, { x: 0, y: -1, z: -0.5 });
    expect(hit.x).toBeCloseTo(5);
    expect(hit.z).toBeCloseTo(5);
  });

  test('rayFloorHit is null when the ray never reaches the floor', () => {
    expect(rayFloorHit({ x: 0, y: 10, z: 0 }, { x: 1, y: 0, z: 0 })).toBeNull(); // parallel
    expect(rayFloorHit({ x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 0 })).toBeNull(); // pointing at the sky
  });

  test('floorHitToMetres: x_m = hit.x, y_m = hit.z, clamped and rounded', () => {
    expect(floorHitToMetres(room, { x: 11.944, z: 1.6123 })).toEqual({ x_m: 11.94, y_m: 1.61 });
    expect(floorHitToMetres(room, { x: -0.3, z: 7 })).toEqual({ x_m: 0, y_m: 6.31 });
  });

  test('metresToWorld is the inverse mapping (y is the height)', () => {
    expect(metresToWorld(6, 3.155, 1.2)).toEqual([6, 1.2, 3.155]);
    expect(metresToWorld(6, 3.155)).toEqual([6, 0, 3.155]);
  });

  test('isNearRoom accepts the floor plus a small margin only', () => {
    expect(isNearRoom(room, { x: 1, z: 1 })).toBe(true);
    expect(isNearRoom(room, { x: -0.3, z: 6.5 })).toBe(true);
    expect(isNearRoom(room, { x: -2, z: 1 })).toBe(false);
    expect(isNearRoom(room, { x: 1, z: 40 })).toBe(false);
    expect(isNearRoom(room, null)).toBe(false);
  });
});

describe('3D: pickSensorOnRay', () => {
  const sensors = [
    { sensorId: 1, x_m: 6, y_m: 3 },
    { sensorId: 2, x_m: 12, y_m: 3 },
    { sensorId: 3, x_m: null, y_m: null },
  ];

  test('returns the sensor whose sphere the ray passes through', () => {
    const ray = { origin: { x: 12, y: 10, z: 3 }, direction: { x: 0, y: -1, z: 0 } };
    expect(pickSensorOnRay(ray, sensors, 1.2, 0.35)?.sensorId).toBe(2);
  });

  test('picks the nearest sphere when two are on the ray', () => {
    const ray = { origin: { x: 0, y: 1.2, z: 3 }, direction: { x: 1, y: 0, z: 0 } };
    expect(pickSensorOnRay(ray, sensors, 1.2, 0.35)?.sensorId).toBe(1);
  });

  test('misses -> null; sensors without coordinates are ignored; spheres behind the camera too', () => {
    expect(pickSensorOnRay({ origin: { x: 9, y: 10, z: 3 }, direction: { x: 0, y: -1, z: 0 } }, sensors, 1.2, 0.35)).toBeNull();
    expect(pickSensorOnRay({ origin: { x: 12, y: 0, z: 3 }, direction: { x: 0, y: -1, z: 0 } }, sensors, 1.2, 0.35)).toBeNull();
  });
});

describe('3D: ACs at ceiling height', () => {
  test('rayPlaneHit meets a horizontal plane at the given height (AC drag follows the cursor)', () => {
    expect(rayPlaneHit({ x: 0, y: 5, z: 0 }, { x: 1, y: -1, z: 0.5 }, 3)).toEqual({ x: 2, z: 1 });
    expect(rayPlaneHit({ x: 0, y: 5, z: 0 }, { x: 1, y: 0, z: 0 }, 3)).toBeNull();
    expect(rayPlaneHit({ x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 }, 3)).toBeNull();
  });

  const acs = [{ id: 1, x_m: 3, y_m: 3 }, { id: 'new-1', x_m: 9, y_m: 3 }];
  const sensors = [{ sensorId: 7, x_m: 9, y_m: 3 }];
  const opts = { acHeight: 3.1, sensorHeight: 1.2, acRadius: 0.55, sensorRadius: 0.35 };

  test('pickPinOnRay finds an AC near the ceiling', () => {
    const ray = { origin: { x: 3, y: 10, z: 3 }, direction: { x: 0, y: -1, z: 0 } };
    expect(pickPinOnRay(ray, { acs, sensors }, opts)).toEqual({ kind: 'ac', id: 1, x_m: 3, y_m: 3 });
  });

  test('a wall AC is picked at its own mounting height, not at the ceiling', () => {
    const wall = { id: 5, x_m: 0, y_m: 3, kind: 'wall', mount_height_m: 2.2 };
    const atWall = { origin: { x: 10, y: 2.2, z: 3 }, direction: { x: -1, y: 0, z: 0 } };
    expect(pickPinOnRay(atWall, { acs: [wall], sensors: [] }, opts)).toMatchObject({ kind: 'ac', id: 5 });
    const atCeiling = { origin: { x: 10, y: 3.1, z: 3 }, direction: { x: -1, y: 0, z: 0 } };
    expect(pickPinOnRay(atCeiling, { acs: [wall], sensors: [] }, opts)).toBeNull();
  });

  test('looking down on an AC above a sensor picks the AC (it is nearer the camera)', () => {
    const ray = { origin: { x: 9, y: 10, z: 3 }, direction: { x: 0, y: -1, z: 0 } };
    expect(pickPinOnRay(ray, { acs, sensors }, opts)).toMatchObject({ kind: 'ac', id: 'new-1' });
  });

  test('a ray at desk height picks the sensor; a miss is null', () => {
    const ray = { origin: { x: 0, y: 1.2, z: 3 }, direction: { x: 1, y: 0, z: 0 } };
    expect(pickPinOnRay(ray, { acs, sensors }, opts)).toEqual({ kind: 'sensor', id: 7, x_m: 9, y_m: 3 });
    expect(pickPinOnRay({ origin: { x: 20, y: 10, z: 3 }, direction: { x: 0, y: -1, z: 0 } }, { acs, sensors }, opts)).toBeNull();
  });
});

test('isClick tells a click from an orbit drag', () => {
  expect(isClick({ clientX: 10, clientY: 10 }, { clientX: 13, clientY: 12 })).toBe(true);
  expect(isClick({ clientX: 10, clientY: 10 }, { clientX: 40, clientY: 10 })).toBe(false);
  expect(isClick(null, { clientX: 1, clientY: 1 })).toBe(false);
});
