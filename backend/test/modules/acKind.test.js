import { describe, test, expect } from 'vitest';
import { nearestWall, resolveAcKind } from '../../src/modules/devices/acKind.js';

const room = { width_m: 20, depth_m: 6, height_m: 3.2 };

describe('nearestWall', () => {
  test('returns the wall within tolerance with the facing into the room (0=+x, 90=+y)', () => {
    expect(nearestWall(room, 0, 3)).toMatchObject({ wall: 'left', facing_deg: 0 });
    expect(nearestWall(room, 20, 3)).toMatchObject({ wall: 'right', facing_deg: 180 });
    expect(nearestWall(room, 5, 0)).toMatchObject({ wall: 'top', facing_deg: 90 });
    expect(nearestWall(room, 5, 6)).toMatchObject({ wall: 'bottom', facing_deg: 270 });
  });
  test('0.05 m tolerance, snapped coordinates, null when in the middle', () => {
    expect(nearestWall(room, 0.05, 3)).toMatchObject({ wall: 'left', x_m: 0, y_m: 3 });
    expect(nearestWall(room, 19.96, 3)).toMatchObject({ wall: 'right', x_m: 20 });
    expect(nearestWall(room, 0.06, 3)).toBeNull();
    expect(nearestWall(room, 10, 3)).toBeNull();
  });
});

describe('resolveAcKind', () => {
  test('cassette clears facing and height', () => {
    expect(resolveAcKind(room, { kind: 'cassette', x_m: 5, y_m: 3, facing_deg: 90, mount_height_m: 2 }))
      .toEqual({ kind: 'cassette', x_m: 5, y_m: 3, facing_deg: null, mount_height_m: null });
  });
  test('wall snaps onto the wall, derives facing, defaults height to 2.2', () => {
    expect(resolveAcKind(room, { kind: 'wall', x_m: 0.03, y_m: 3 }))
      .toEqual({ kind: 'wall', x_m: 0, y_m: 3, facing_deg: 0, mount_height_m: 2.2 });
  });
  test('wall keeps an explicit facing and height', () => {
    expect(resolveAcKind(room, { kind: 'wall', x_m: 5, y_m: 0, facing_deg: 120, mount_height_m: 2.5 }))
      .toMatchObject({ y_m: 0, facing_deg: 120, mount_height_m: 2.5 });
  });
  test('wall away from a wall, or higher than the room, throws', () => {
    expect(() => resolveAcKind(room, { kind: 'wall', x_m: 5, y_m: 3 })).toThrow('ac_wall_required');
    expect(() => resolveAcKind(room, { kind: 'wall', x_m: 0, y_m: 3, mount_height_m: 3.3 })).toThrow('invalid_mount_height');
    expect(() => resolveAcKind(room, { kind: 'wall', x_m: 0, y_m: 3, mount_height_m: 0.1 })).toThrow('invalid_mount_height');
  });
});
