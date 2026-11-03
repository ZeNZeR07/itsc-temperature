export const TEMP_MIN_VALID = -10;
export const TEMP_MAX_VALID = 60;

const LABEL_MAX = 64;
const SENSOR_TOPIC = /^tele\/([^/]+)\/SENSOR$/;
const LWT_TOPIC = /^tele\/([^/]+)\/LWT$/;

function normalizeMac(value) {
  if (typeof value !== 'string') return null;
  const m = value.replace(/[:-]/g, '').toLowerCase();
  return /^[0-9a-f]{12}$/.test(m) ? m : null;
}

function findMac(key, value) {
  const fromField = normalizeMac(value.mac) ?? normalizeMac(value.MAC);
  if (fromField) return fromField;
  const m = /([0-9a-f]{12})$/i.exec(key);
  return m ? m[1].toLowerCase() : null;
}

const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function parseSensorMessage(topic, payloadText, receivedAt) {
  const t = SENSOR_TOPIC.exec(topic);
  if (!t) return null;
  let data;
  try {
    data = JSON.parse(payloadText);
  } catch {
    return null;
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;

  const gateway = t[1];
  const readings = [];
  const rejected = [];
  for (const [key, value] of Object.entries(data)) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue;
    if (!('Temperature' in value)) continue;

    const temp = value.Temperature;
    if (typeof temp !== 'number' || !Number.isFinite(temp)) {
      rejected.push({ key, reason: 'not_number' });
      continue;
    }
    if (temp < TEMP_MIN_VALID || temp > TEMP_MAX_VALID) {
      rejected.push({ key, reason: 'out_of_range' });
      continue;
    }
    const mac = findMac(key, value);
    if (!mac) {
      rejected.push({ key, reason: 'no_mac' });
      continue;
    }
    readings.push({
      mac,
      gateway,
      ts: receivedAt,
      temp_raw: temp,
      humidity: numOrNull(value.Humidity),
      battery: numOrNull(value.Battery),
      rssi: numOrNull(value.RSSI),
      label: key.slice(0, LABEL_MAX),
    });
  }
  return { gateway, readings, rejected };
}

export function parseLwt(topic, payloadText) {
  const t = LWT_TOPIC.exec(topic);
  if (!t) return null;
  if (payloadText === 'Online') return { gateway: t[1], online: true };
  if (payloadText === 'Offline') return { gateway: t[1], online: false };
  return null;
}
