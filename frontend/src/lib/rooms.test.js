import { test, expect } from 'vitest';
import { pickRoomId, roomLabel } from './rooms.js';

const ROOMS = [{ id: 1 }, { id: 2 }];

test('pickRoomId keeps a live selection', () => {
  expect(pickRoomId(2, ROOMS)).toBe(2);
  expect(pickRoomId('2', ROOMS)).toBe('2');
});

test('pickRoomId falls back to the first centre when the selection is archived / unknown / empty', () => {
  expect(pickRoomId(9, ROOMS)).toBe(1);
  expect(pickRoomId(null, ROOMS)).toBe(1);
  expect(pickRoomId('', ROOMS)).toBe(1);
});

test('pickRoomId returns null (empty state) when no centre is left', () => {
  expect(pickRoomId(1, [])).toBeNull();
});

test('roomLabel marks a deleted centre', () => {
  expect(roomLabel({ roomName: 'A', roomArchived: true })).toBe('A (ลบแล้ว)');
  expect(roomLabel({ roomName: 'A', roomArchived: false })).toBe('A');
  expect(roomLabel({ roomName: null })).toBe('-');
  expect(roomLabel(undefined)).toBe('-');
});
