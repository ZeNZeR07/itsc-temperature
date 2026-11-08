// A sensor can be heard by two gateways (or Tasmota can repeat its last value): the reading must count once, otherwise
// readings_raw / readings_1m would hold two samples for one measurement. Per sensor we keep the last ACCEPTED reading; a
// reading with the same value (temperature and humidity) inside the window is a duplicate. A changed value is always new.
export const DEDUPE_WINDOW_MS = 20_000;

export function createDeduper({ windowMs = DEDUPE_WINDOW_MS } = {}) {
  const last = new Map(); // sensorId -> { ts, temp_raw, humidity }
  return {
    check({ sensorId, ts, temp_raw: temp, humidity = null }) {
      const prev = last.get(sensorId);
      const hum = humidity ?? null;
      if (prev && ts - prev.ts < windowMs && prev.temp_raw === temp && prev.humidity === hum) return { accept: false };
      last.set(sensorId, { ts, temp_raw: temp, humidity: hum });
      return { accept: true };
    },
    forget: (sensorId) => last.delete(sensorId),
  };
}
