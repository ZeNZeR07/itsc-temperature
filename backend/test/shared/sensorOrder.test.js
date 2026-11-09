import { test, expect } from 'vitest';
import { compareSensors, sortSensors } from '../../../shared/sensorOrder.js';

test('sensors are ordered by added_at, then by id', () => {
  const list = [
    { id: 1, added_at: 300 },
    { id: 2, added_at: 100 },
    { id: 3, added_at: 100 },
    { id: 4, added_at: 200 },
  ];
  expect(sortSensors(list).map((s) => s.id)).toEqual([2, 3, 4, 1]);
});

test('a missing added_at counts as the oldest; ties and missing values fall back to id', () => {
  const list = [{ id: 5, added_at: 50 }, { id: 9, added_at: null }, { id: 7 }];
  expect(sortSensors(list).map((s) => s.id)).toEqual([7, 9, 5]);
  expect(compareSensors({ id: 1, added_at: 10 }, { id: 2, added_at: 10 })).toBeLessThan(0);
});

test('sortSensors does not mutate its input and accepts null', () => {
  const list = [{ id: 2, added_at: 2 }, { id: 1, added_at: 3 }];
  sortSensors(list);
  expect(list.map((s) => s.id)).toEqual([2, 1]);
  expect(sortSensors(null)).toEqual([]);
});

test('works on latest-reading rows (sensorId / addedAt)', () => {
  const rows = [{ sensorId: 2, addedAt: 20 }, { sensorId: 1, addedAt: 30 }];
  expect(sortSensors(rows).map((s) => s.sensorId)).toEqual([2, 1]);
});
