import { test, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const handlers = {};
const fakeSocket = {
  on: vi.fn((ev, fn) => {
    handlers[ev] = fn;
  }),
  off: vi.fn(),
  disconnect: vi.fn(),
};
const io = vi.fn(() => fakeSocket);
vi.mock('socket.io-client', () => ({ io: (...a) => io(...a) }));

const { useSocketStatus, disconnectSocket } = await import('./useSocket.js');

test('useSocketStatus opens the socket itself, so pages without live events do not show ขาดการเชื่อมต่อ', () => {
  io.mockClear();
  const { result, unmount } = renderHook(() => useSocketStatus());
  expect(io).toHaveBeenCalledTimes(1);
  act(() => handlers.connect());
  expect(result.current.connected).toBe(true);
  unmount();
  act(() => disconnectSocket());
});
