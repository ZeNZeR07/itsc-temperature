import { describe, test, expect } from 'vitest';
import { fillSeries, hasEdgeGap } from './mergeSeries.js';

const pt = (ts, avg) => ({ ts, avg, min: avg, max: avg });

describe('fillSeries', () => {
  test('coarse points fill the part the finer data does not cover, never overlap it', () => {
    const raw = [{ sensorId: 1, points: [pt(50, 25), pt(60, 25.1), pt(70, 25.2)] }];
    const coarse = [{ sensorId: 1, points: [pt(0, 24), pt(30, 24.5), pt(60, 25), pt(90, 26), pt(500, 27)] }];
    const out = fillSeries([raw, coarse], 0, 100);
    expect(out[0].points.map((p) => p.ts)).toEqual([0, 30, 50, 60, 70, 90]); // 500 is outside the span
    expect(out[0].points.find((p) => p.ts === 60).avg).toBe(25.1); // the finer value wins
  });
  test('a sensor with no finer points at all takes the coarse ones; three layers go fine → coarse', () => {
    const raw = [{ sensorId: 1, points: [pt(80, 1)] }, { sensorId: 2, points: [] }];
    const m1 = [{ sensorId: 1, points: [pt(40, 2)] }, { sensorId: 2, points: [pt(10, 3)] }];
    const h1 = [{ sensorId: 1, points: [pt(0, 4), pt(40, 5)] }, { sensorId: 2, points: [pt(0, 6)] }];
    const out = fillSeries([raw, m1, h1], 0, 100);
    expect(out.find((s) => s.sensorId === 1).points.map((p) => [p.ts, p.avg])).toEqual([[0, 4], [40, 2], [80, 1]]);
    expect(out.find((s) => s.sensorId === 2).points.map((p) => p.ts)).toEqual([0, 10]);
  });
});

describe('hasEdgeGap', () => {
  test('true when a sensor starts late or ends early; sensors without data do not count', () => {
    const s = [{ sensorId: 1, points: [pt(100, 1), pt(900, 1)] }];
    expect(hasEdgeGap(s, 0, 1000, 50)).toBe(true);
    expect(hasEdgeGap(s, 90, 910, 50)).toBe(false);
    expect(hasEdgeGap(s, 90, 1000, 50)).toBe(true);
    expect(hasEdgeGap([{ sensorId: 1, points: [] }], 0, 1000, 50)).toBe(false);
  });
});
