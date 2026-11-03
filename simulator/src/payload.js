const pad = (n) => String(n).padStart(2, '0');

// Tasmota reports local time as ISO-8601 without a zone suffix.
function localIso(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function buildSensorPayload(sensors, time) {
  const obj = { Time: localIso(time) };
  for (const s of sensors) {
    obj[s.label] = { mac: s.mac, Temperature: s.temp, Humidity: s.humidity, Battery: s.battery, RSSI: s.rssi };
  }
  return JSON.stringify(obj);
}
