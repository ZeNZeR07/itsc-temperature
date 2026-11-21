// State of the simulator control panel: plain data + a pure reducer with hand-written validation (no extra dependencies).
// reduce(state, action) returns a NEW state or throws ControlError (message in Thai, shown inline on the page).
import { SCENARIOS, DEFAULT_SENSORS } from '../scenarios.js';

export const LIMITS = {
  intervalSec: { min: 5, max: 600 },
  flapPeriodSec: { min: 5, max: 600 },
  temp: { min: -10, max: 60 },
  humidity: { min: 0, max: 100 },
  battery: { min: 0, max: 100 },
  rssi: { min: -100, max: -30 },
  maxSensors: 12,
};

// Simulated sensors live in the locally administered range 02:51:4d (bit 0x02 of the first byte set) that real hardware can never have.
// Real Xiaomi LYWSD03 sensors are always a4:c1:38 — the simulator must never impersonate them.
export const SIM_PREFIX = '02514d';
const REAL_PREFIX = 'a4c138';
const SIM_PREFIX_TEXT = '02:51:4D';

export const PRESETS = {
  hot: { temp: 30 },
  cold: { temp: 15 },
  lowBattery: { battery: 15 },
  weakSignal: { rssi: -90 },
};

const MANUAL_DEFAULTS = { temp: 24, humidity: 55, battery: 80, rssi: -65 };
const FIELD_LABEL = { temp: 'อุณหภูมิ', humidity: 'ความชื้น', battery: 'แบตเตอรี่', rssi: 'สัญญาณ' };
const FIELD_UNIT = { temp: '°C', humidity: '%', battery: '%', rssi: 'dBm' };
const FIELD_DECIMALS = { temp: 1, humidity: 1, battery: 0, rssi: 0 };

export class ControlError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'ControlError';
    this.status = status;
  }
}

const hexOf = (input) => (typeof input === 'string' ? input.trim().toLowerCase().replace(/[:-]/g, '') : '');

// 12 lower-case hex digits of a SIMULATED MAC (02:51:4d:xx:xx:xx), else null.
export function normalizeMac(input) {
  const hex = hexOf(input);
  return /^02514d[0-9a-f]{6}$/.test(hex) ? hex : null;
}

export const formatMac = (mac) => mac.match(/.{2}/g).join(':');

// The next free 02:51:4d:00:00:NN (with colons) — pre-filled in the add form.
export function nextFreeSimMac(state) {
  const used = new Set(state.sensors.map((s) => s.mac));
  for (let n = 1; n <= 0xffffff; n++) {
    const mac = SIM_PREFIX + n.toString(16).padStart(6, '0');
    if (!used.has(mac)) return formatMac(mac);
  }
  return null;
}

const round = (x, decimals) => {
  const f = 10 ** decimals;
  return Math.round(x * f) / f;
};

function makeSensor(mac, label) {
  return { mac, label: label ?? `MI_${mac.toUpperCase()}`, mode: 'auto', send: true, manual: { ...MANUAL_DEFAULTS }, last: null, lastAuto: null, hiddenBy: null };
}

export function createInitialState({ intervalSec, scenario, flapMs } = {}) {
  if (!SCENARIOS[scenario]) throw new Error(`ไม่รู้จัก scenario "${scenario}" — เลือกได้: ${Object.keys(SCENARIOS).join(', ')}`);
  return {
    defaults: { intervalSec, scenario, flapMs },
    gateway: { online: true, intervalSec, scenario, flapEnabled: flapMs !== undefined, flapPeriodMs: flapMs ?? 30000 },
    sensors: DEFAULT_SENSORS.map((s) => makeSensor(s.mac, s.label)),
  };
}

function num(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ControlError(`${label} ต้องเป็นตัวเลข`);
  return value;
}

function bounded(value, { min, max }, label, unit, decimals) {
  const n = num(value, label);
  if (n < min || n > max) throw new ControlError(`${label} ต้องอยู่ระหว่าง ${min} ถึง ${max} ${unit}`.trim());
  return round(n, decimals);
}

function rejectUnknown(obj, allowed) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) throw new ControlError('ข้อมูลที่ส่งมาไม่ถูกต้อง');
  const bad = Object.keys(obj).find((k) => !allowed.includes(k));
  if (bad) throw new ControlError(`ไม่รู้จักช่อง "${bad}"`);
}

function applyGatewayPatch(gateway, patch) {
  rejectUnknown(patch, ['online', 'intervalSec', 'scenario', 'flapEnabled', 'flapPeriodSec']);
  const next = { ...gateway };
  if ('online' in patch) {
    if (typeof patch.online !== 'boolean') throw new ControlError('สวิตช์เปิด/ปิดเกตเวย์ต้องเป็นเปิดหรือปิดเท่านั้น');
    next.online = patch.online;
  }
  if ('intervalSec' in patch) {
    next.intervalSec = bounded(patch.intervalSec, LIMITS.intervalSec, 'ความถี่ในการส่ง', 'วินาที', 0);
  }
  if ('scenario' in patch) {
    if (!Object.hasOwn(SCENARIOS, patch.scenario)) throw new ControlError(`ไม่รู้จักสถานการณ์ "${patch.scenario}"`);
    next.scenario = patch.scenario;
  }
  if ('flapEnabled' in patch) {
    if (typeof patch.flapEnabled !== 'boolean') throw new ControlError('สวิตช์หลุด/กลับมาต้องเป็นเปิดหรือปิดเท่านั้น');
    next.flapEnabled = patch.flapEnabled;
  }
  if ('flapPeriodSec' in patch) {
    next.flapPeriodMs = bounded(patch.flapPeriodSec, LIMITS.flapPeriodSec, 'รอบหลุด/กลับมา', 'วินาที', 0) * 1000;
  }
  return next;
}

function validManual(manual) {
  rejectUnknown(manual, Object.keys(MANUAL_DEFAULTS));
  const out = {};
  for (const key of Object.keys(manual)) out[key] = bounded(manual[key], LIMITS[key], FIELD_LABEL[key], FIELD_UNIT[key], FIELD_DECIMALS[key]);
  return out;
}

function findIndex(state, mac) {
  const norm = normalizeMac(mac);
  const i = norm ? state.sensors.findIndex((s) => s.mac === norm) : -1;
  if (i < 0) throw new ControlError('ไม่พบเซนเซอร์นี้ในตัวจำลอง', 404);
  return i;
}

const replaceAt = (list, i, item) => list.map((x, j) => (j === i ? item : x));
// the values to start MANUAL from: the last AUTO values, else defaults
const baseForManual = (sensor) => (sensor.lastAuto ? { ...sensor.lastAuto } : { ...MANUAL_DEFAULTS });

function applySensorPatch(sensor, patch) {
  rejectUnknown(patch, ['mode', 'send', 'manual']);
  const next = { ...sensor, manual: { ...sensor.manual } };
  const manual = 'manual' in patch ? validManual(patch.manual) : {};
  if ('send' in patch) {
    if (typeof patch.send !== 'boolean') throw new ControlError('สวิตช์ส่งข้อมูลต้องเป็นเปิดหรือปิดเท่านั้น');
    next.send = patch.send;
  }
  if ('mode' in patch) {
    if (patch.mode !== 'auto' && patch.mode !== 'manual') throw new ControlError('โหมดต้องเป็น "auto" หรือ "manual"');
    // AUTO -> MANUAL: start from what the sensor was last sending on its own
    if (patch.mode === 'manual' && sensor.mode === 'auto') next.manual = baseForManual(sensor);
    next.mode = patch.mode;
  }
  Object.assign(next.manual, manual);
  return next;
}

export function reduce(state, action) {
  switch (action.type) {
    case 'gateway':
      return { ...state, gateway: applyGatewayPatch(state.gateway, action.patch) };

    case 'sensor': {
      const i = findIndex(state, action.mac);
      return { ...state, sensors: replaceAt(state.sensors, i, applySensorPatch(state.sensors[i], action.patch)) };
    }

    case 'preset': {
      const i = findIndex(state, action.mac);
      if (!Object.hasOwn(PRESETS, action.preset)) throw new ControlError(`ไม่รู้จักค่าสำเร็จรูป "${action.preset}"`);
      return { ...state, sensors: replaceAt(state.sensors, i, applySensorPatch(state.sensors[i], { mode: 'manual', manual: PRESETS[action.preset] })) };
    }

    case 'addSensor': {
      if (hexOf(action.mac).startsWith(REAL_PREFIX)) throw new ControlError('MAC ขึ้นต้นด้วย A4:C1:38 เป็นของอุปกรณ์จริง ห้ามใช้ในตัวจำลอง — เซนเซอร์จำลองต้องใช้ MAC ที่ขึ้นต้นด้วย 02:51:4D');
      const mac = normalizeMac(action.mac);
      if (!mac) throw new ControlError(`เซนเซอร์จำลองต้องใช้ MAC ที่ขึ้นต้นด้วย ${SIM_PREFIX_TEXT} — ช่วงนี้อุปกรณ์จริงไม่มีทางใช้`);
      if (state.sensors.some((s) => s.mac === mac)) throw new ControlError('เซนเซอร์ MAC นี้มีอยู่แล้ว');
      if (state.sensors.length >= LIMITS.maxSensors) throw new ControlError(`เพิ่มเซนเซอร์ได้สูงสุด ${LIMITS.maxSensors} ตัว`);
      return { ...state, sensors: [...state.sensors, makeSensor(mac)] };
    }

    case 'removeSensor': {
      const i = findIndex(state, action.mac);
      return { ...state, sensors: state.sensors.filter((_, j) => j !== i) };
    }

    // what the simulator just did: per sensor the values actually sent (sent=true) and the auto values it would have generated
    case 'observed': {
      const byMac = new Map(action.items.map((it) => [it.mac, it]));
      return {
        ...state,
        sensors: state.sensors.map((s) => {
          const it = byMac.get(s.mac);
          if (!it) return s;
          return {
            ...s,
            last: it.sent ? { ...it.values, at: action.at } : null,
            lastAuto: it.auto ? { ...it.auto } : s.lastAuto,
            hiddenBy: it.hiddenBy ?? null, // the scenario that left this sensor out of the last round (AUTO only)
          };
        }),
      };
    }

    case 'reset':
      return createInitialState(state.defaults);

    default:
      throw new ControlError(`ไม่รู้จักคำสั่ง "${action.type}"`);
  }
}

// What the HTTP API returns (MACs with colons, no internals).
export function toPublicState(state) {
  const g = state.gateway;
  return {
    gateway: { online: g.online, intervalSec: g.intervalSec, scenario: g.scenario, flapEnabled: g.flapEnabled, flapPeriodSec: g.flapPeriodMs / 1000 },
    sensors: state.sensors.map((s) => ({ mac: formatMac(s.mac), label: s.label, mode: s.mode, send: s.send, manual: { ...s.manual }, last: s.last ? { ...s.last } : null, hiddenBy: s.hiddenBy })),
    nextMac: nextFreeSimMac(state),
    scenarios: Object.keys(SCENARIOS),
    limits: LIMITS,
  };
}
