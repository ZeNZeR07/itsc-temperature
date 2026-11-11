// Tasmota command builders + reply parsers, shared by the browser (USB setup over Web Serial) and the backend (remote settings over MQTT).
// Every command name below was checked against https://tasmota.github.io/docs/Commands/ (t14): Backlog (";" separator, up to 30 commands),
// SSId<1..2>, Password<1..2> (WiFi, 64 chars max), Topic, FriendlyName<x>, MqttHost (not ".local"), MqttPort (2..32766), MqttUser,
// MqttPassword (min 5 chars), TelePeriod (10..3600), SetOption115 (ESP32 BLE / MI32). pvvx sensors need nothing besides SetOption115:
// the Tasmota Bluetooth page says the pvvx custom firmware "will work out of the box with Tasmota".

export const TELE_PERIOD = { min: 10, max: 3600, default: 60 };
export const BACKLOG_MAX_COMMANDS = 30;
const LINE_MAX = 300; // keeps every serial/MQTT line far below Tasmota's input buffer

export const validateTelePeriod = (v) => Number.isInteger(v) && v >= TELE_PERIOD.min && v <= TELE_PERIOD.max;

const forbidden = (v) => /[;\r\n\0]/.test(v);

// kind: 'ssid' | 'password'. Returns an error code or null. ";" splits a Backlog and a newline ends the serial line, so neither is allowed.
export function validateWifiValue(kind, value) {
  const v = typeof value === 'string' ? value : '';
  if (kind === 'ssid') {
    if (!v) return 'ssid_required';
    if (forbidden(v)) return 'value_forbidden_char';
    if (new TextEncoder().encode(v).length > 32) return 'ssid_too_long';
    return null;
  }
  if (forbidden(v)) return 'value_forbidden_char';
  if (v.length < 8) return 'password_too_short'; // WPA2-PSK minimum
  if (v.length > 64) return 'password_too_long';
  return null;
}

function need(code) {
  throw new Error(code);
}

const checkWifi = (ssid, password) => {
  const e = validateWifiValue('ssid', ssid) ?? validateWifiValue('password', password);
  if (e) need(e);
};

// [[name, value], ...] -> ['Backlog A 1; B 2', ...] (several lines when the list is long)
export function backlogLines(commands) {
  const lines = [];
  let cur = [];
  const flush = () => { if (cur.length) lines.push(`Backlog ${cur.join('; ')}`); cur = []; };
  for (const [name, value] of commands) {
    const part = value === undefined || value === '' ? name : `${name} ${value}`;
    if (cur.length >= BACKLOG_MAX_COMMANDS || `Backlog ${[...cur, part].join('; ')}`.length > LINE_MAX) flush();
    cur.push(part);
  }
  flush();
  return lines;
}

// The broker address a board is told to connect to. Returns an error code or null. A loopback address (localhost, 127.x, ::1) is
// refused: it would point the board at itself - the one address a board can never use to reach the server.
export function validateMqttHost(value) {
  const host = String(value ?? '').trim();
  if (!host) return 'mqtt_host_required';
  if (forbidden(host) || /\s/.test(host)) return 'value_forbidden_char';
  if (/\.local$/i.test(host)) return 'mqtt_host_local';
  const bare = host.replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '').toLowerCase();
  if (bare === 'localhost' || bare.endsWith('.localhost')) return 'mqtt_host_loopback';
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(bare) || bare === '0.0.0.0') return 'mqtt_host_loopback';
  if (/^(0{1,4}:){7}0{0,3}1$/.test(bare) || bare === '::1') return 'mqtt_host_loopback';
  return null;
}

// Console lines for a gateway that is set up over USB. wifi = { ssid1, password1, ssid2?, password2? },
// mqtt = { host, port, user, password, topic }. WiFi first, so the board is on the network when the MQTT settings apply.
export function buildSetupLines({ wifi, mqtt, friendlyName, telePeriod = TELE_PERIOD.default }) {
  checkWifi(wifi?.ssid1, wifi?.password1);
  const commands = [['SSId1', wifi.ssid1], ['Password1', wifi.password1]];
  if (wifi.ssid2) {
    checkWifi(wifi.ssid2, wifi.password2);
    commands.push(['SSId2', wifi.ssid2], ['Password2', wifi.password2]);
  }
  const host = String(mqtt?.host ?? '').trim();
  const hostError = validateMqttHost(host);
  if (hostError) need(hostError);
  if (!Number.isInteger(mqtt.port) || mqtt.port < 2 || mqtt.port > 32766) need('mqtt_port_invalid');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(mqtt.topic ?? '') || mqtt.user !== mqtt.topic) need('mqtt_topic_invalid');
  if (typeof mqtt.password !== 'string' || forbidden(mqtt.password)) need('value_forbidden_char');
  if (mqtt.password.length < 5) need('mqtt_password_short');
  if (!validateTelePeriod(telePeriod)) need('tele_period_invalid');
  const name = typeof friendlyName === 'string' ? friendlyName.trim().slice(0, 32) : '';
  if (name && forbidden(name)) need('value_forbidden_char');
  // MqttUser = Topic (the broker ACL only lets a gateway write under tele/<its username>/)
  commands.push(
    ['Topic', mqtt.topic],
    ...(name ? [['FriendlyName1', name]] : []),
    ['MqttHost', host],
    ['MqttPort', String(mqtt.port)],
    ['MqttUser', mqtt.user],
    ['MqttPassword', mqtt.password],
    ['TelePeriod', String(telePeriod)],
    ['SetOption115', '1'],
  );
  return backlogLines(commands);
}

// Payload(s) for cmnd/<topic>/Backlog: the new network becomes SSID1; the old one is kept as SSID2 (fallback) when given.
export function buildWifiChange({ ssid, password, keepOld = null }) {
  checkWifi(ssid, password);
  const commands = [];
  if (keepOld) {
    checkWifi(keepOld.ssid, keepOld.password);
    commands.push(['SSId2', keepOld.ssid], ['Password2', keepOld.password]);
  }
  commands.push(['SSId1', ssid], ['Password1', password]);
  return backlogLines(commands).map((l) => l.replace(/^Backlog /, ''));
}

// Payload for cmnd/<topic>/Backlog that changes only the MQTT password (the user name is the Topic and stays).
export function buildMqttCredentialChange({ password }) {
  if (typeof password !== 'string' || forbidden(password)) need('value_forbidden_char');
  if (password.length < 5) need('mqtt_password_short');
  return `MqttPassword ${password}`;
}

// "0T01:02:03" (days T hh:mm:ss) or the older "1 02:33:26" -> seconds, else null
export function parseTasmotaUptime(text) {
  const m = /^(\d+)(?:T|\s+)(\d{1,2}):(\d{2}):(\d{2})$/.exec(String(text ?? '').trim());
  return m ? Number(m[1]) * 86400 + Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4]) : null;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v) => (typeof v === 'string' && v ? v : null);

// Reply of `Status 0` (stat/<topic>/STATUS0) -> the few fields the admin page shows. Missing parts become null.
export function parseStatus(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const sts = obj.StatusSTS ?? {};
  const wifi = sts.Wifi ?? {};
  return {
    version: str(obj.StatusFWR?.Version),
    ip: str(obj.StatusNET?.IPAddress),
    hostname: str(obj.StatusNET?.Hostname),
    ssid: str(wifi.SSId),
    rssiPct: num(wifi.RSSI),
    signalDbm: num(wifi.Signal),
    uptimeS: num(sts.UptimeSec) ?? parseTasmotaUptime(sts.Uptime),
    mqttHost: str(obj.StatusMQT?.MqttHost),
    mqttPort: num(obj.StatusMQT?.MqttPort),
    telePeriod: num(obj.StatusLOG?.TelePeriod),
  };
}
