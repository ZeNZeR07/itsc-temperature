import { test, expect, vi } from 'vitest';
import { createEventBus } from '../../src/core/eventBus.js';

test('delivers payload and unsubscribes', () => {
  const bus = createEventBus();
  const h = vi.fn();
  const off = bus.on('x', h);
  bus.emit('x', { a: 1 });
  expect(h).toHaveBeenCalledWith({ a: 1 });
  off();
  bus.emit('x', { a: 2 });
  expect(h).toHaveBeenCalledTimes(1);
});

test('a throwing handler does not stop others', () => {
  const bus = createEventBus();
  const b = vi.fn();
  bus.on('x', () => { throw new Error('boom'); });
  bus.on('x', b);
  expect(() => bus.emit('x', { n: 1 })).not.toThrow();
  expect(b).toHaveBeenCalledWith({ n: 1 });
});
