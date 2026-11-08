import { buildSetupLines } from '../../../../shared/tasmota.js';
import { openSession, InstallError } from './serialSession.js';

export { InstallError };

const DEFAULT_TIMEOUTS = {
  aliveMs: 25_000, // a freshly flashed board needs a few seconds to boot
  settleMs: 1200,
  resultMs: 8000,
  wifiMs: 60_000,
  wifiGraceMs: 12_000, // after Tasmota prints a WiFi failure it retries; give it this long before giving up
  mqttMs: 60_000,
  mqttGraceMs: 15_000,
  pollMs: 2000,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jsonOf = (line) => {
  const i = line.indexOf('{');
  if (i < 0) return null;
  try { return JSON.parse(line.slice(i)); } catch { return null; }
};
const isStatusNet = (l) => l.includes('"StatusNET"');
const ipOf = (line) => {
  const ip = jsonOf(line)?.StatusNET?.IPAddress;
  return ip && ip !== '0.0.0.0' ? ip : null;
};
// only WiFi / MQTT lines of the Tasmota log are kept as technical detail (never the commands that were typed)
const relevant = (lines) => lines.filter((l) => /WIF:|MQT:/.test(l)).slice(-6).join('\n');

const WIFI_FAIL = /WIF:.*(Connect failed|failed)/i;
function wifiFailureCode(lines) {
  const text = lines.filter((l) => WIFI_FAIL.test(l)).join('\n');
  if (/incorrect password|wrong password/i.test(text)) return 'wifi_bad_password';
  if (/cannot be reached|cannot be found|no ssid|not found/i.test(text)) return 'wifi_not_found';
  return 'wifi_failed';
}
const MQTT_FAIL = /MQT: Connect failed to .*rc (-?\d+)/i;
function mqttFailureCode(lines) {
  const rcs = lines.map((l) => MQTT_FAIL.exec(l)?.[1]).filter((v) => v !== undefined).map(Number);
  if (!rcs.length) return 'mqtt_failed';
  return rcs.some((rc) => rc === 4 || rc === 5) ? 'mqtt_bad_credentials' : 'mqtt_unreachable';
}

// Sends the gateway settings over the USB serial console of a board that already runs Tasmota, then watches the Tasmota log until it
// has joined WiFi and connected to MQTT. onStep({ id, status: 'running'|'done'|'error', detail? }) reports progress for the UI.
// The WiFi password only goes to the board: it is not part of any error, log excerpt or request to our server.
export async function runUsbSetup({
  port, wifi, mqtt, friendlyName, telePeriod, onStep = () => {}, timeouts = {},
}) {
  const T = { ...DEFAULT_TIMEOUTS, ...timeouts };
  // everything that can be wrong with the input is found before the port is touched
  let setupLines;
  try {
    setupLines = buildSetupLines({ wifi, mqtt, friendlyName, ...(telePeriod !== undefined && { telePeriod }) });
  } catch (err) {
    throw new InstallError(err.message);
  }

  let session = null;
  const step = async (id, fn) => {
    onStep({ id, status: 'running' });
    try {
      const r = await fn();
      onStep({ id, status: 'done' });
      return r;
    } catch (err) {
      onStep({ id, status: 'error', detail: err.detail ?? null });
      throw err;
    }
  };

  try {
    session = await step('open', () => openSession(port));

    // is it Tasmota and awake? `Status 5` answers with the network info as JSON
    const alive = async () => {
      const t0 = Date.now();
      for (;;) {
        const mark = session.mark();
        try {
          await session.writeLine('Status 5');
          return await session.waitFor(isStatusNet, { mark, timeoutMs: 2500 });
        } catch { /* not yet */ }
        if (Date.now() - t0 > T.aliveMs) throw new InstallError('no_response');
        await sleep(T.pollMs);
      }
    };
    await step('alive', alive);

    await step('settings', async () => {
      for (let i = 0; i < setupLines.length; i += 1) {
        if (i > 0) await alive(); // a setting that restarts Tasmota may have rebooted it between two lines
        const mark = session.mark();
        await session.writeLine(setupLines[i]);
        try {
          await session.waitFor((l) => l.includes('RESULT'), { mark, timeoutMs: T.resultMs });
        } catch {
          throw new InstallError('no_response');
        }
        await sleep(T.settleMs);
      }
    });

    // SetOption115 (BLE) only takes effect after a restart
    const bootMark = await step('restart', async () => {
      await alive();
      const mark = session.mark();
      await session.writeLine('Restart 1');
      return mark;
    });

    // joined WiFi? poll Status 5 for an IP; remember when Tasmota last printed a failure
    const ip = await step('wifi', async () => {
      const t0 = Date.now();
      let failedAt = null;
      for (;;) {
        const mark = session.mark();
        await session.writeLine('Status 5');
        try {
          const reply = await session.waitFor(isStatusNet, { mark, timeoutMs: Math.max(T.pollMs, 400) });
          const found = ipOf(reply);
          if (found) return found;
        } catch { /* rebooting */ }
        const since = session.since(bootMark);
        if (since.some((l) => WIFI_FAIL.test(l))) failedAt ??= Date.now();
        const over = Date.now() - t0 > T.wifiMs || (failedAt && Date.now() - failedAt > T.wifiGraceMs);
        if (over) throw new InstallError(wifiFailureCode(since), relevant(since));
        await sleep(T.pollMs);
      }
    });

    await step('mqtt', async () => {
      const t0 = Date.now();
      let failedAt = null;
      for (;;) {
        const since = session.since(bootMark);
        if (since.some((l) => /MQT: Connected/.test(l) || /LWT = Online/.test(l))) return;
        if (since.some((l) => MQTT_FAIL.test(l))) failedAt ??= Date.now();
        const over = Date.now() - t0 > T.mqttMs || (failedAt && Date.now() - failedAt > T.mqttGraceMs);
        if (over) {
          const code = mqttFailureCode(since);
          throw new InstallError(code, `${mqtt.host}:${mqtt.port}\n${relevant(since)}`);
        }
        await sleep(Math.min(T.pollMs, 200));
      }
    });

    return { ip };
  } finally {
    await session?.close();
  }
}
