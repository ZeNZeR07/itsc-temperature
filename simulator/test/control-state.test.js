import { test, expect, describe } from 'vitest';
import { createInitialState, reduce, normalizeMac, formatMac, toPublicState, ControlError, LIMITS, REAL_MACS } from '../src/control/state.js';

const init = () => createInitialState({ intervalSec: 10, scenario: 'normal' });
const sensor = (st, mac) => st.sensors.find((s) => s.mac === mac);
const A = 'a4c1384167e1';

describe('initial state', () => {
  test('3 default sensors in AUTO, sending, gateway online', () => {
    const st = init();
    expect(st.sensors.map((s) => s.mac)).toEqual(['a4c1384167e1', 'a4c138000202', 'a4c138000003']);
    expect(st.sensors.every((s) => s.mode === 'auto' && s.send === true)).toBe(true);
    expect(st.gateway).toMatchObject({ online: true, intervalSec: 10, scenario: 'normal', flapEnabled: false });
  });
  test('unknown scenario is refused', () => {
    expect(() => createInitialState({ intervalSec: 10, scenario: 'nope' })).toThrow(/scenario/);
  });
});

describe('mac helpers', () => {
  test('normalize accepts colons / uppercase', () => {
    expect(normalizeMac('A4:C1:38:00:AB:cd')).toBe('a4c13800abcd');
    expect(formatMac('a4c13800abcd')).toBe('a4:c1:38:00:ab:cd');
  });
  test('refuses malformed MAC', () => {
    expect(normalizeMac('a4:c1:38:00:ab')).toBeNull();
    expect(normalizeMac('b8:27:eb:00:00:01')).toBeNull();
    expect(normalizeMac(42)).toBeNull();
  });
});

describe('gateway patch', () => {
  test('applies valid values', () => {
    const st = reduce(init(), { type: 'gateway', patch: { online: false, intervalSec: 30, scenario: 'ac_fault', flapEnabled: true, flapPeriodSec: 20 } });
    expect(st.gateway).toMatchObject({ online: false, intervalSec: 30, scenario: 'ac_fault', flapEnabled: true, flapPeriodMs: 20000 });
  });
  test.each([
    [{ intervalSec: 4 }, /5/],
    [{ intervalSec: 601 }, /600/],
    [{ intervalSec: 'x' }, /ตัวเลข/],
    [{ scenario: 'boom' }, /สถานการณ์/],
    [{ online: 'yes' }, /เปิด/],
    [{ flapPeriodSec: 1 }, /5/],
    [{ nope: 1 }, /ไม่รู้จัก/],
  ])('rejects %j', (patch, re) => {
    expect(() => reduce(init(), { type: 'gateway', patch })).toThrow(re);
  });
  test('errors are ControlError with status 400', () => {
    try {
      reduce(init(), { type: 'gateway', patch: { intervalSec: 1 } });
    } catch (e) {
      expect(e).toBeInstanceOf(ControlError);
      expect(e.status).toBe(400);
    }
  });
});

describe('sensor patch', () => {
  test('AUTO -> MANUAL pre-fills with last auto values', () => {
    let st = init();
    st = reduce(st, { type: 'observed', at: 1000, items: [{ mac: A, sent: true, auto: { temp: 23.4, humidity: 56.1, battery: 88, rssi: -65 }, values: { temp: 23.4, humidity: 56.1, battery: 88, rssi: -65 } }] });
    st = reduce(st, { type: 'sensor', mac: A, patch: { mode: 'manual' } });
    expect(sensor(st, A).mode).toBe('manual');
    expect(sensor(st, A).manual).toEqual({ temp: 23.4, humidity: 56.1, battery: 88, rssi: -65 });
  });
  test('MANUAL fields override the pre-fill; temp rounded to 0.1', () => {
    let st = reduce(init(), { type: 'sensor', mac: A, patch: { mode: 'manual', manual: { temp: 30.04 } } });
    expect(sensor(st, A).manual.temp).toBe(30);
    st = reduce(st, { type: 'sensor', mac: A, patch: { manual: { temp: 28.76, rssi: -80 } } });
    expect(sensor(st, A).manual).toMatchObject({ temp: 28.8, rssi: -80 });
  });
  test('going back to AUTO keeps the manual values', () => {
    let st = reduce(init(), { type: 'sensor', mac: A, patch: { mode: 'manual', manual: { temp: 31 } } });
    st = reduce(st, { type: 'sensor', mac: A, patch: { mode: 'auto' } });
    expect(sensor(st, A).mode).toBe('auto');
    expect(sensor(st, A).manual.temp).toBe(31);
  });
  test('send switch', () => {
    const st = reduce(init(), { type: 'sensor', mac: A, patch: { send: false } });
    expect(sensor(st, A).send).toBe(false);
  });
  test.each([
    [{ manual: { temp: 61 } }, /อุณหภูมิ/],
    [{ manual: { temp: -10.5 } }, /อุณหภูมิ/],
    [{ manual: { humidity: 101 } }, /ความชื้น/],
    [{ manual: { battery: -1 } }, /แบตเตอรี่/],
    [{ manual: { rssi: -20 } }, /สัญญาณ/],
    [{ manual: { rssi: -101 } }, /สัญญาณ/],
    [{ manual: { temp: 'abc' } }, /ตัวเลข/],
    [{ manual: { temp: NaN } }, /ตัวเลข/],
    [{ mode: 'weird' }, /โหมด/],
    [{ send: 1 }, /ส่งข้อมูล/],
  ])('rejects %j', (patch, re) => {
    expect(() => reduce(init(), { type: 'sensor', mac: A, patch })).toThrow(re);
  });
  test('limits are inclusive', () => {
    const st = reduce(init(), { type: 'sensor', mac: A, patch: { manual: { temp: -10, humidity: 100, battery: 0, rssi: -30 } } });
    expect(sensor(st, A).manual).toEqual({ temp: -10, humidity: 100, battery: 0, rssi: -30 });
    expect(LIMITS.temp).toEqual({ min: -10, max: 60 });
  });
  test('unknown sensor -> 404', () => {
    try {
      reduce(init(), { type: 'sensor', mac: 'a4c138ffffff', patch: { send: false } });
      throw new Error('should have thrown');
    } catch (e) {
      expect(e.status).toBe(404);
    }
  });
  test('failed validation leaves the old state unchanged (input not mutated)', () => {
    const st = init();
    const before = JSON.stringify(st);
    expect(() => reduce(st, { type: 'sensor', mac: A, patch: { mode: 'manual', manual: { temp: 99 } } })).toThrow();
    expect(JSON.stringify(st)).toBe(before);
  });
});

describe('presets', () => {
  test.each([
    ['hot', { temp: 30 }],
    ['cold', { temp: 15 }],
    ['lowBattery', { battery: 15 }],
    ['weakSignal', { rssi: -90 }],
  ])('%s switches to MANUAL with the value', (preset, expected) => {
    const st = reduce(init(), { type: 'preset', mac: A, preset });
    expect(sensor(st, A).mode).toBe('manual');
    expect(sensor(st, A).manual).toMatchObject(expected);
  });
  test('a second preset keeps the first (applied on the current manual values)', () => {
    let st = reduce(init(), { type: 'preset', mac: A, preset: 'hot' });
    st = reduce(st, { type: 'preset', mac: A, preset: 'lowBattery' });
    expect(sensor(st, A).manual).toMatchObject({ temp: 30, battery: 15 });
  });
  test('unknown preset is refused', () => {
    expect(() => reduce(init(), { type: 'preset', mac: A, preset: 'x' })).toThrow(/ค่าสำเร็จรูป/);
  });
});

describe('add / remove sensor', () => {
  test('adds a sim sensor with a label from its MAC', () => {
    const st = reduce(init(), { type: 'addSensor', mac: 'A4:C1:38:12:34:56' });
    const s = sensor(st, 'a4c138123456');
    expect(s).toMatchObject({ label: 'MI_A4C138123456', mode: 'auto', send: true });
  });
  test('refuses the 3 real sensors, with or without colons', () => {
    expect(REAL_MACS).toEqual(['a4c138ea7953', 'a4c138bfe154', 'a4c1384167e2']);
    for (const mac of ['a4c138ea7953', 'A4:C1:38:BF:E1:54', 'a4:c1:38:41:67:e2']) {
      expect(() => reduce(init(), { type: 'addSensor', mac })).toThrow(/เซนเซอร์จริง/);
    }
  });
  test('refuses malformed and duplicate MAC', () => {
    expect(() => reduce(init(), { type: 'addSensor', mac: 'zz' })).toThrow(/a4:c1:38/);
    expect(() => reduce(init(), { type: 'addSensor', mac: 'b8:27:eb:00:00:01' })).toThrow(/a4:c1:38/);
    expect(() => reduce(init(), { type: 'addSensor', mac: A })).toThrow(/มีอยู่แล้ว/);
  });
  test('limits the number of sensors', () => {
    let st = init();
    for (let i = 0; i < LIMITS.maxSensors - 3; i++) st = reduce(st, { type: 'addSensor', mac: `a4c13800a0${String(i).padStart(2, '0')}` });
    expect(st.sensors).toHaveLength(LIMITS.maxSensors);
    expect(() => reduce(st, { type: 'addSensor', mac: 'a4c13800ffff' })).toThrow(/สูงสุด/);
  });
  test('removes', () => {
    const st = reduce(init(), { type: 'removeSensor', mac: A });
    expect(sensor(st, A)).toBeUndefined();
    expect(st.sensors).toHaveLength(2);
    expect(() => reduce(st, { type: 'removeSensor', mac: A })).toThrow(/ไม่พบ/);
  });
});

describe('observed / reset / public state', () => {
  test('observed stores what was actually sent and what was not', () => {
    let st = init();
    st = reduce(st, {
      type: 'observed', at: 5000,
      items: [
        { mac: A, sent: true, values: { temp: 24, humidity: 55, battery: 88, rssi: -65 }, auto: { temp: 24, humidity: 55, battery: 88, rssi: -65 } },
        { mac: 'a4c138000202', sent: false, auto: { temp: 25, humidity: 54, battery: 82, rssi: -72 } },
      ],
    });
    expect(sensor(st, A).last).toEqual({ temp: 24, humidity: 55, battery: 88, rssi: -65, at: 5000 });
    expect(sensor(st, 'a4c138000202').last).toBeNull();
    expect(sensor(st, 'a4c138000202').lastAuto.temp).toBe(25);
  });
  test('observed remembers which scenario hid a sensor (so the page can say why)', () => {
    let st = init();
    st = reduce(st, { type: 'observed', at: 5000, items: [{ mac: 'a4c138000202', sent: false, hiddenBy: 'sensor_offline', auto: { temp: 25, humidity: 54, battery: 82, rssi: -72 } }] });
    expect(sensor(st, 'a4c138000202').hiddenBy).toBe('sensor_offline');
    expect(toPublicState(st).sensors[1].hiddenBy).toBe('sensor_offline');
    st = reduce(st, { type: 'observed', at: 6000, items: [{ mac: 'a4c138000202', sent: true, values: { temp: 25, humidity: 54, battery: 82, rssi: -72 }, auto: { temp: 25, humidity: 54, battery: 82, rssi: -72 } }] });
    expect(sensor(st, 'a4c138000202').hiddenBy).toBeNull();
    expect(toPublicState(st).sensors[0].hiddenBy).toBeNull();
  });
  test('reset returns to the start state', () => {
    let st = init();
    st = reduce(st, { type: 'gateway', patch: { online: false, intervalSec: 99, scenario: 'low_battery' } });
    st = reduce(st, { type: 'preset', mac: A, preset: 'hot' });
    st = reduce(st, { type: 'addSensor', mac: 'a4c138123456' });
    st = reduce(st, { type: 'reset' });
    expect(st).toEqual(init());
  });
  test('public state exposes colon MACs and hides internals', () => {
    const pub = toPublicState(init());
    expect(pub.sensors[0].mac).toBe('a4:c1:38:41:67:e1');
    expect(pub.sensors[0]).not.toHaveProperty('lastAuto');
    expect(pub.gateway).toMatchObject({ online: true, intervalSec: 10, scenario: 'normal', flapEnabled: false, flapPeriodSec: 30 });
    expect(pub.limits.intervalSec).toEqual({ min: 5, max: 600 });
  });
});
