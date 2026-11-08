import { describe, test, expect } from 'vitest';
import {
  acKindLabel, acKindText, DEFAULT_WALL_HEIGHT_M, kindChangeFields, snapToWall, validateMountHeight, wallAcPlacement3d, wallBar2d,
} from './acKind.js';

const room = { width_m: 20, depth_m: 6, height_m: 3.2 };

describe('snapToWall', () => {
  test('clamps to the nearest wall; facing = perpendicular into the room (0=+x, 90=+y, 180=-x, 270=-y)', () => {
    expect(snapToWall(room, 1, 3)).toEqual({ x_m: 0, y_m: 3, facing_deg: 0, wall: 'left' });
    expect(snapToWall(room, 19, 2.5)).toEqual({ x_m: 20, y_m: 2.5, facing_deg: 180, wall: 'right' });
    expect(snapToWall(room, 10, 0.4)).toEqual({ x_m: 10, y_m: 0, facing_deg: 90, wall: 'top' });
    expect(snapToWall(room, 10, 5.5)).toEqual({ x_m: 10, y_m: 6, facing_deg: 270, wall: 'bottom' });
  });
  test('stays inside the room along the wall and rounds to 2 decimals', () => {
    expect(snapToWall(room, 10.126, 0.2)).toMatchObject({ x_m: 10.13, y_m: 0 });
    expect(snapToWall(room, 30, 0.2)).toMatchObject({ x_m: 20, y_m: 0 });
    expect(snapToWall(room, -3, 9)).toMatchObject({ y_m: 6 });
  });
  test('picks the wall with the smallest distance', () => {
    expect(snapToWall(room, 2, 1).wall).toBe('top');
    expect(snapToWall(room, 1, 2).wall).toBe('left');
  });
});

describe('kindChangeFields', () => {
  const ac = { kind: 'cassette', x_m: 1, y_m: 3, facing_deg: null, mount_height_m: null };
  test('to wall: snaps onto the nearest wall and sets facing + default height', () => {
    expect(kindChangeFields(room, ac, 'wall')).toEqual({ kind: 'wall', x_m: 0, y_m: 3, facing_deg: 0, mount_height_m: DEFAULT_WALL_HEIGHT_M });
  });
  test('to cassette: clears facing and height, keeps the position', () => {
    const wall = { kind: 'wall', x_m: 0, y_m: 3, facing_deg: 0, mount_height_m: 2.5 };
    expect(kindChangeFields(room, wall, 'cassette')).toEqual({ kind: 'cassette', facing_deg: null, mount_height_m: null });
  });
});

describe('validateMountHeight', () => {
  test('0.3 m up to the room height', () => {
    expect(validateMountHeight('2.2', room)).toBeNull();
    expect(validateMountHeight('0.3', room)).toBeNull();
    expect(validateMountHeight('3.2', room)).toBeNull();
    expect(validateMountHeight('3.3', room)).toMatch(/ระหว่าง 0.3 ถึง 3.2/);
    expect(validateMountHeight('0.2', room)).not.toBeNull();
    expect(validateMountHeight('', room)).not.toBeNull();
    expect(validateMountHeight('abc', room)).not.toBeNull();
  });
  test('capped at 6 m like the server, even in a taller room', () => {
    const tall = { ...room, height_m: 10 };
    expect(validateMountHeight('6', tall)).toBeNull();
    expect(validateMountHeight('6.5', tall)).toMatch(/ระหว่าง 0.3 ถึง 6/);
  });
});

describe('labels', () => {
  test('Thai kind labels and detail text', () => {
    expect(acKindLabel('cassette')).toBe('ฝังเพดาน');
    expect(acKindLabel('wall')).toBe('ติดผนัง');
    expect(acKindLabel(undefined)).toBe('ฝังเพดาน');
    expect(acKindText({})).toBe('ชนิด: ฝังเพดาน');
    expect(acKindText({ kind: 'wall', mount_height_m: 2.2 })).toBe('ชนิด: ติดผนัง · สูงจากพื้น 2.20 ม.');
    expect(acKindText({ kind: 'wall', mount_height_m: null })).toBe('ชนิด: ติดผนัง');
  });
});

describe('wallBar2d', () => {
  test('bar flush with the wall, arrow pointing into the room', () => {
    const left = wallBar2d({ x_m: 0, y_m: 3, facing_deg: 0 });
    expect(left.rect).toMatchObject({ x: 0, y: 3 - 0.45, width: 0.22, height: 0.9 });
    expect(left.arrow.from.x).toBeCloseTo(0.22);
    expect(left.arrow.to.x).toBeGreaterThan(left.arrow.from.x);
    expect(left.arrow.to.y).toBeCloseTo(3);
    const right = wallBar2d({ x_m: 20, y_m: 3, facing_deg: 180 });
    expect(right.rect).toMatchObject({ x: 20 - 0.22, width: 0.22, height: 0.9 });
    expect(right.arrow.to.x).toBeLessThan(right.arrow.from.x);
    const top = wallBar2d({ x_m: 5, y_m: 0, facing_deg: 90 });
    expect(top.rect).toMatchObject({ x: 5 - 0.45, y: 0, width: 0.9, height: 0.22 });
    expect(top.arrow.to.y).toBeGreaterThan(top.arrow.from.y);
    const bottom = wallBar2d({ x_m: 5, y_m: 6, facing_deg: 270 });
    expect(bottom.rect).toMatchObject({ y: 6 - 0.22 });
    expect(bottom.arrow.to.y).toBeLessThan(bottom.arrow.from.y);
  });
});

describe('wallAcPlacement3d', () => {
  test('flat box 0.9 x 0.3 x 0.2 on the wall at mount height, depth axis along the facing', () => {
    const p = wallAcPlacement3d({ x_m: 0, y_m: 3, facing_deg: 0, mount_height_m: 2.2 });
    expect(p.size).toEqual([0.9, 0.3, 0.2]);
    expect(p.position[0]).toBeCloseTo(0.1); // half the depth into the room
    expect(p.position[1]).toBe(2.2);
    expect(p.position[2]).toBeCloseTo(3);
    // local +z must map onto the facing direction (world +x): (sin r, cos r) = (1, 0)
    expect(Math.sin(p.rotationY)).toBeCloseTo(1);
    expect(Math.cos(p.rotationY)).toBeCloseTo(0);
    const top = wallAcPlacement3d({ x_m: 5, y_m: 0, facing_deg: 90, mount_height_m: 2.5 });
    expect(top.position[2]).toBeCloseTo(0.1);
    expect(Math.sin(top.rotationY)).toBeCloseTo(0);
    expect(Math.cos(top.rotationY)).toBeCloseTo(1);
  });
  test('missing height falls back to 2.2 m, missing facing to 0', () => {
    expect(wallAcPlacement3d({ x_m: 0, y_m: 1 }).position[1]).toBe(2.2);
  });
});
