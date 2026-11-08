import { test, expect, describe } from 'vitest';
import { modelOffsetFor } from './modelAlign.js';

const BOX = { min: { x: -2, y: 0.5, z: -1 }, max: { x: 4, y: 3, z: 3 } };

describe('modelOffsetFor', () => {
  test('moves the min x/z corner to 0,0 and the lowest point to the floor', () => {
    expect(modelOffsetFor(BOX)).toEqual({ offset_x: 2, offset_y: -0.5, offset_z: 1 });
  });
  test('no bounds -> zeros; bounds without y keep y at 0', () => {
    expect(modelOffsetFor(null)).toEqual({ offset_x: 0, offset_y: 0, offset_z: 0 });
    expect(modelOffsetFor({ min: { x: -11.94, z: -3.155 } })).toEqual({ offset_x: 11.94, offset_y: 0, offset_z: 3.155 });
  });
  test('scale multiplies the model before it is moved (x, y and z)', () => {
    expect(modelOffsetFor(BOX, { scale: 2 })).toEqual({ offset_x: 4, offset_y: -1, offset_z: 2 });
  });
  test('rotation 90° (three.js, about the model origin): the rotated footprint is what is moved to 0,0', () => {
    // x' = x cos + z sin ; z' = -x sin + z cos ; at 90°: x' = z, z' = -x  -> x' in [-1,3], z' in [-4,2]
    expect(modelOffsetFor(BOX, { rotation_y: 90 })).toEqual({ offset_x: 1, offset_y: -0.5, offset_z: 4 });
  });
  test('rotation 180° and -90°', () => {
    expect(modelOffsetFor(BOX, { rotation_y: 180 })).toEqual({ offset_x: 4, offset_y: -0.5, offset_z: 3 });
    // -90°: x' = -z, z' = x -> x' in [-3,1], z' in [-2,4]
    expect(modelOffsetFor(BOX, { rotation_y: -90 })).toEqual({ offset_x: 3, offset_y: -0.5, offset_z: 2 });
  });
  test('results are rounded to mm and never -0', () => {
    const o = modelOffsetFor({ min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } });
    expect(Object.is(o.offset_x, -0)).toBe(false);
    expect(Object.is(o.offset_y, -0)).toBe(false);
    expect(Object.is(o.offset_z, -0)).toBe(false);
  });
});
