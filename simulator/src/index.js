import mqtt from 'mqtt';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { buildSensorPayload } from './payload.js';
import { SCENARIOS } from './scenarios.js';
import { createTasmotaEmulator } from './tasmota.js';
import { createInitialState, reduce, toPublicState, ControlError } from './control/state.js';
import { createControlServer } from './control/server.js';

const pick = ({ temp, humidity, battery, rssi }) => ({ temp, humidity, battery, rssi });

// the broker URL shown on the control page must not leak a password
function redactUrl(url) {
  try {
    const u = new URL(url);
    u.username = '';
    u.password = '';
    return u.href;
  } catch {
    return String(url).replace(/\/\/[^@/]*@/, '//');
  }
}

// duplicateGateway (optional): a second simulated gateway that hears the same sensors, to exercise the server's de-duplication.
// It publishes the same values with a stronger RSSI. When the broker has auth on, pass duplicateUsername / duplicatePassword.
// controlPort (optional, dev only): opens the control web page + API on 127.0.0.1:<port> (0 = any free port); see control/.
export async function startSimulator({ url, gateway, scenario = 'normal', interval = 60, username, password, duplicateGateway, duplicateUsername, duplicatePassword, restartOffline = true, flapMs, controlPort }) {
  if (!SCENARIOS[scenario]) throw new Error(`Unknown scenario "${scenario}". Choose one of: ${Object.keys(SCENARIOS).join(', ')}`);
  if (!(interval > 0)) throw new Error('interval must be > 0 seconds');
  if (flapMs !== undefined && !(flapMs > 0)) throw new Error('flap-ms must be > 0');
  if (duplicateGateway && duplicateGateway === gateway) throw new Error('duplicate gateway must differ from the gateway');
  if (controlPort !== undefined && !(Number.isInteger(controlPort) && controlPort >= 0 && controlPort <= 65535)) throw new Error('control-port must be an integer 0-65535');

  // Everything the control page can change lives in `state` (control/state.js); the timers below follow it.
  let state = createInitialState({ intervalSec: interval, scenario, flapMs });

  const lwtTopic = `tele/${gateway}/LWT`;
  const sensorTopic = `tele/${gateway}/SENSOR`;
  const client = await mqtt.connectAsync(url, {
    username,
    password,
    will: { topic: lwtTopic, payload: Buffer.from('Offline'), retain: true, qos: 1 },
  });
  const publishLwt = (text) => client.publishAsync(lwtTopic, text, { retain: true, qos: 1 }).catch(() => {});
  await client.publishAsync(lwtTopic, 'Online', { retain: true, qos: 1 });

  // Answers the web page's remote-settings commands like Tasmota does (cmnd/<gateway>/<Command> -> stat/<gateway>/<RESULT|STATUS0>).
  const tasmota = createTasmotaEmulator({ topic: gateway });
  await client.subscribeAsync(`cmnd/${gateway}/+`, { qos: 1 });
  client.on('message', (topic, buf) => {
    const m = /^cmnd\/[^/]+\/([A-Za-z0-9_]+)$/.exec(topic);
    if (!m) return;
    for (const r of tasmota.handle(m[1], buf.toString('utf8'))) {
      client.publishAsync(`stat/${gateway}/${r.suffix}`, r.payload, { qos: 1 }).catch(() => {});
    }
    if (tasmota.restartRequested() && restartOffline && state.gateway.online) {
      // a restart drops the gateway for a moment: Offline now, Online again a second later (--no-restart-offline keeps it online, e.g. for e2e)
      publishLwt('Offline');
      restartTimer = setTimeout(() => { if (state.gateway.online) publishLwt('Online'); }, 1000);
    }
  });
  let restartTimer = null;

  // The second gateway: own connection (own LWT), same measurements, RSSI +8 dB (closer to the sensors).
  let dup = null;
  if (duplicateGateway) {
    const dupLwt = `tele/${duplicateGateway}/LWT`;
    dup = {
      lwtTopic: dupLwt,
      sensorTopic: `tele/${duplicateGateway}/SENSOR`,
      client: await mqtt.connectAsync(url, {
        username: duplicateUsername,
        password: duplicatePassword,
        will: { topic: dupLwt, payload: Buffer.from('Offline'), retain: true, qos: 1 },
      }),
    };
    await dup.client.publishAsync(dupLwt, 'Online', { retain: true, qos: 1 });
  }

  // Simulated time advances by the interval per tick so scenarios behave as if per real minute.
  let tick = 0;
  let lastPublishAt = null;
  // Returns 'sent' | 'offline' (gateway switched off) | 'empty' (every sensor is switched off / hidden by the scenario).
  const publishOnce = async () => {
    if (!state.gateway.online) return 'offline';
    const tMin = (tick++ * state.gateway.intervalSec) / 60;
    const base = state.sensors.map(({ mac, label }) => ({ mac, label }));
    const autoByMac = new Map(SCENARIOS[state.gateway.scenario](tMin, base).map((s) => [s.mac, s]));
    const normalByMac = new Map(SCENARIOS.normal(tMin, base).map((s) => [s.mac, s]));
    const states = [];
    const items = [];
    for (const s of state.sensors) {
      const auto = autoByMac.get(s.mac);
      const autoValues = pick(auto ?? normalByMac.get(s.mac));
      // MANUAL wins over the scenario; a sensor the scenario hides (sensor_offline) is simply not sent in AUTO
      const values = !s.send ? null : s.mode === 'manual' ? { ...s.manual } : auto ? pick(auto) : null;
      items.push({ mac: s.mac, sent: values !== null, values, auto: autoValues, hiddenBy: s.send && s.mode === 'auto' && !auto ? state.gateway.scenario : null });
      if (values) states.push({ mac: s.mac, label: s.label, ...values });
    }
    if (!states.length) {
      state = reduce(state, { type: 'observed', at: Date.now(), items });
      return 'empty';
    }
    const now = new Date();
    await client.publishAsync(sensorTopic, buildSensorPayload(states, now), { qos: 1 });
    if (dup) {
      const closer = states.map((s) => ({ ...s, rssi: s.rssi + 8 }));
      await dup.client.publishAsync(dup.sensorTopic, buildSensorPayload(closer, now), { qos: 1 });
    }
    lastPublishAt = now.getTime();
    state = reduce(state, { type: 'observed', at: lastPublishAt, items });
    return 'sent';
  };

  let timer = null;
  const schedulePublish = () => {
    clearInterval(timer);
    timer = setInterval(() => {
      publishOnce().catch((err) => console.error('publish failed:', err.message));
    }, state.gateway.intervalSec * 1000);
  };
  await publishOnce();
  schedulePublish();

  // A bad connection: LWT Offline / Online every flap period (what the real "lab" gateway did before the dev broker bug was fixed).
  let flapTimer = null;
  let flapOnline = true;
  const scheduleFlap = () => {
    clearInterval(flapTimer);
    flapTimer = null;
    if (!state.gateway.flapEnabled) return;
    flapTimer = setInterval(() => {
      if (!state.gateway.online) return; // switched off by hand: stay Offline
      flapOnline = !flapOnline;
      publishLwt(flapOnline ? 'Online' : 'Offline');
    }, state.gateway.flapPeriodMs);
  };
  scheduleFlap();

  // Brings the running timers / LWT in line with a state change made from the control page.
  async function applyEffects(prev) {
    const was = prev.gateway;
    const now = state.gateway;
    if (was.online !== now.online) {
      flapOnline = true;
      await publishLwt(now.online ? 'Online' : 'Offline');
    }
    if (was.intervalSec !== now.intervalSec) schedulePublish();
    if (was.flapEnabled !== now.flapEnabled || was.flapPeriodMs !== now.flapPeriodMs) {
      const wasDropped = !flapOnline;
      scheduleFlap();
      if (!now.flapEnabled && wasDropped && now.online) {
        flapOnline = true;
        await publishLwt('Online'); // flapping switched off while it was in its "dropped" phase
      }
    }
  }

  const snapshot = () => ({
    ...toPublicState(state),
    meta: { brokerUrl: redactUrl(url), gatewayTopic: gateway, sensorTopic, connected: client.connected, lastPublishAt },
  });

  const controller = {
    getState: snapshot,
    async dispatch(action) {
      const prev = state;
      state = reduce(state, action); // throws ControlError (state stays as it was)
      await applyEffects(prev);
      // after a reset show the real values right away instead of waiting for the next tick
      if (action.type === 'reset') await publishOnce().catch(() => {});
      return snapshot();
    },
    async publishNow() {
      const r = await publishOnce();
      if (r === 'offline') throw new ControlError('เกตเวย์ปิดอยู่ — เปิดเกตเวย์ก่อนจึงจะส่งข้อมูลได้', 409);
      if (r === 'empty') throw new ControlError('ไม่มีเซนเซอร์ที่เปิดส่งข้อมูลอยู่เลย', 409);
    },
  };

  let control = null;
  if (controlPort !== undefined) {
    try {
      control = await createControlServer({ port: controlPort, controller });
    } catch (err) {
      clearInterval(timer);
      clearInterval(flapTimer);
      clearTimeout(restartTimer);
      await client.endAsync(true);
      if (dup) await dup.client.endAsync(true);
      throw new Error(`เปิดหน้าควบคุมที่พอร์ต ${controlPort} ไม่ได้: ${err.message}`);
    }
  }

  return {
    controlPort: control?.port,
    controlAddress: control?.address,
    async stop() {
      await control?.close();
      clearInterval(timer);
      clearInterval(flapTimer);
      clearTimeout(restartTimer);
      try {
        await client.publishAsync(lwtTopic, 'Offline', { retain: true, qos: 1 });
      } catch { /* connection may already be gone */ }
      await client.endAsync();
      if (dup) {
        try { await dup.client.publishAsync(dup.lwtTopic, 'Offline', { retain: true, qos: 1 }); } catch { /* already gone */ }
        await dup.client.endAsync();
      }
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: {
      url: { type: 'string', default: 'mqtt://localhost:1883' },
      gateway: { type: 'string', default: 'sim_gw' },
      scenario: { type: 'string', default: 'normal' },
      interval: { type: 'string', default: '60' },
      username: { type: 'string' },
      password: { type: 'string' },
      'duplicate-gateway': { type: 'string' },
      'duplicate-username': { type: 'string' },
      'duplicate-password': { type: 'string' },
      'no-restart-offline': { type: 'boolean', default: false },
      'flap-ms': { type: 'string' },
      'control-port': { type: 'string' },
    },
  });
  const { 'duplicate-gateway': duplicateGateway, 'duplicate-username': duplicateUsername, 'duplicate-password': duplicatePassword, 'no-restart-offline': noRestartOffline, 'flap-ms': flapMs, 'control-port': controlPort, ...rest } = values;
  // the dev broker with MQTT_AUTH_DB needs a gateway login: MQTT_SIM_USERNAME / MQTT_SIM_PASSWORD in the repo-root .env
  rest.username ??= process.env.MQTT_SIM_USERNAME || undefined;
  rest.password ??= process.env.MQTT_SIM_PASSWORD || undefined;
  const sim = await startSimulator({ ...rest, interval: Number(values.interval), duplicateGateway, duplicateUsername, duplicatePassword, restartOffline: !noRestartOffline, flapMs: flapMs === undefined ? undefined : Number(flapMs), controlPort: controlPort === undefined ? undefined : Number(controlPort) });
  console.log(`simulator running: gateway=${values.gateway}${duplicateGateway ? ` + duplicate gateway ${duplicateGateway}` : ''} scenario=${values.scenario} interval=${values.interval}s`);
  if (sim.controlPort !== undefined) console.log(`หน้าควบคุมตัวจำลอง: http://127.0.0.1:${sim.controlPort}`);
  const stop = () => sim.stop().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
