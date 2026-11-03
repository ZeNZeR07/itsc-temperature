import { test, expect } from 'vitest';
import { createFakeClock, systemClock } from '../../src/core/clock.js';

test('fake clock interval fires per elapsed period and now advances', async () => {
  const c = createFakeClock(1000);
  let n = 0;
  c.setInterval(() => n++, 1000);
  await c.advance(3500);
  expect(n).toBe(3);
  expect(c.now()).toBe(4500);
});

test('fake clock fires timers in time order and supports clear', async () => {
  const c = createFakeClock(0);
  const order = [];
  c.setTimeout(() => order.push('b'), 200);
  c.setTimeout(() => order.push('a'), 100);
  const t = c.setTimeout(() => order.push('x'), 150);
  c.clearTimeout(t);
  await c.advance(300);
  expect(order).toEqual(['a', 'b']);
});

test('system clock exposes the clock surface', () => {
  expect(typeof systemClock.now()).toBe('number');
  for (const k of ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout']) expect(typeof systemClock[k]).toBe('function');
});
