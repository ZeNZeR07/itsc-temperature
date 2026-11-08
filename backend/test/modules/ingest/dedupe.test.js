import { describe, test, expect } from 'vitest';
import { createDeduper, DEDUPE_WINDOW_MS } from '../../../src/modules/ingest/dedupe.js';

const r = (over = {}) => ({ sensorId: 1, gatewayId: 1, ts: 1_000_000, temp_raw: 24.5, humidity: 55, ...over });

describe('createDeduper', () => {
  test('the default window is 20 s', () => {
    expect(DEDUPE_WINDOW_MS).toBe(20_000);
  });

  test('the first reading of a sensor is accepted', () => {
    expect(createDeduper().check(r()).accept).toBe(true);
  });

  test('same value from another gateway within the window is a duplicate', () => {
    const d = createDeduper();
    d.check(r());
    expect(d.check(r({ gatewayId: 2, ts: 1_005_000 })).accept).toBe(false);
    expect(d.check(r({ gatewayId: 2, ts: 1_019_999 })).accept).toBe(false);
  });

  test('same value after the window counts again (it is a new measurement)', () => {
    const d = createDeduper();
    d.check(r());
    expect(d.check(r({ gatewayId: 2, ts: 1_020_000 })).accept).toBe(true);
  });

  test('a changed temperature or humidity from the other gateway is accepted', () => {
    const d = createDeduper();
    d.check(r());
    expect(d.check(r({ gatewayId: 2, ts: 1_002_000, temp_raw: 24.6 })).accept).toBe(true);
    expect(d.check(r({ gatewayId: 1, ts: 1_003_000, temp_raw: 24.6, humidity: 56 })).accept).toBe(true);
  });

  test('the same gateway repeating a stale value inside the window counts once', () => {
    const d = createDeduper();
    d.check(r());
    expect(d.check(r({ ts: 1_004_000 })).accept).toBe(false);
  });

  test('the window is measured from the last ACCEPTED reading, so a stream of duplicates cannot starve a real sample', () => {
    const d = createDeduper();
    d.check(r());
    expect(d.check(r({ gatewayId: 2, ts: 1_015_000 })).accept).toBe(false);
    expect(d.check(r({ ts: 1_021_000 })).accept).toBe(true);
  });

  test('sensors are independent', () => {
    const d = createDeduper();
    d.check(r());
    expect(d.check(r({ sensorId: 2, gatewayId: 2, ts: 1_001_000 })).accept).toBe(true);
  });

  test('a custom window and null humidity work', () => {
    const d = createDeduper({ windowMs: 1000 });
    d.check(r({ humidity: null }));
    expect(d.check(r({ gatewayId: 2, ts: 1_000_500, humidity: null })).accept).toBe(false);
    expect(d.check(r({ gatewayId: 2, ts: 1_001_000, humidity: null })).accept).toBe(true);
  });

  test('forget() drops a sensor (deleted / disabled)', () => {
    const d = createDeduper();
    d.check(r());
    d.forget(1);
    expect(d.check(r({ gatewayId: 2, ts: 1_001_000 })).accept).toBe(true);
  });
});
