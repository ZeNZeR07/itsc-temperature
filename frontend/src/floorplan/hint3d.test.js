import { test, expect } from 'vitest';
import { hint3d } from './hint3d.js';

test('mouse hint mentions right-click and wheel; touch hint mentions fingers, not the mouse', () => {
  const mouse = hint3d(false);
  expect(mouse).toContain('คลิกขวา');
  expect(mouse).toContain('ล้อเมาส์');
  const touch = hint3d(true);
  expect(touch).toContain('นิ้ว');
  expect(touch).not.toContain('เมาส์');
  expect(touch).not.toContain('คลิก');
});
