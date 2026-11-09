import mqtt from 'mqtt';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { buildSensorPayload } from './payload.js';
import { SCENARIOS, DEFAULT_SENSORS } from './scenarios.js';
import { createTasmotaEmulator } from './tasmota.js';

// duplicateGateway (optional): a second simulated gateway that hears the same sensors, to exercise the server's de-duplication.
// It publishes the same values with a stronger RSSI. When the broker has auth on, pass duplicateUsername / duplicatePassword.
export async function startSimulator({ url, gateway, scenario = 'normal', interval = 60, username, password, duplicateGateway, duplicateUsername, duplicatePassword, restartOffline = true, flapMs }) {
  const scenarioFn = SCENARIOS[scenario];
  if (!scenarioFn) throw new Error(`Unknown scenario "${scenario}". Choose one of: ${Object.keys(SCENARIOS).join(', ')}`);
  if (!(interval > 0)) throw new Error('interval must be > 0 seconds');
  if (flapMs !== undefined && !(flapMs > 0)) throw new Error('flap-ms must be > 0');
  if (duplicateGateway && duplicateGateway === gateway) throw new Error('duplicate gateway must differ from the gateway');

  const lwtTopic = `tele/${gateway}/LWT`;
  const sensorTopic = `tele/${gateway}/SENSOR`;
  const client = await mqtt.connectAsync(url, {
    username,
    password,
    will: { topic: lwtTopic, payload: Buffer.from('Offline'), retain: true, qos: 1 },
  });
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
    if (tasmota.restartRequested() && restartOffline) {
      // a restart drops the gateway for a moment: Offline now, Online again a second later (--no-restart-offline keeps it online, e.g. for e2e)
      client.publishAsync(lwtTopic, 'Offline', { retain: true, qos: 1 }).catch(() => {});
      restartTimer = setTimeout(() => client.publishAsync(lwtTopic, 'Online', { retain: true, qos: 1 }).catch(() => {}), 1000);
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

  // Simulated time advances by `interval` seconds per tick so scenarios behave as if per real minute.
  let tick = 0;
  const publishOnce = async () => {
    const tMin = (tick++ * interval) / 60;
    const states = scenarioFn(tMin, DEFAULT_SENSORS);
    const now = new Date();
    await client.publishAsync(sensorTopic, buildSensorPayload(states, now), { qos: 1 });
    if (dup) {
      const closer = states.map((s) => ({ ...s, rssi: s.rssi + 8 }));
      await dup.client.publishAsync(dup.sensorTopic, buildSensorPayload(closer, now), { qos: 1 });
    }
  };
  await publishOnce();
  const timer = setInterval(() => {
    publishOnce().catch((err) => console.error('publish failed:', err.message));
  }, interval * 1000);

  // A bad connection: LWT Offline / Online every flapMs (what the real "lab" gateway did before the dev broker bug was fixed).
  let flapTimer = null;
  if (flapMs) {
    let online = true;
    flapTimer = setInterval(() => {
      online = !online;
      client.publishAsync(lwtTopic, online ? 'Online' : 'Offline', { retain: true, qos: 1 }).catch(() => {});
    }, flapMs);
  }

  return {
    async stop() {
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
    },
  });
  const { 'duplicate-gateway': duplicateGateway, 'duplicate-username': duplicateUsername, 'duplicate-password': duplicatePassword, 'no-restart-offline': noRestartOffline, 'flap-ms': flapMs, ...rest } = values;
  // the dev broker with MQTT_AUTH_DB needs a gateway login: MQTT_SIM_USERNAME / MQTT_SIM_PASSWORD in the repo-root .env
  rest.username ??= process.env.MQTT_SIM_USERNAME || undefined;
  rest.password ??= process.env.MQTT_SIM_PASSWORD || undefined;
  const sim = await startSimulator({ ...rest, interval: Number(values.interval), duplicateGateway, duplicateUsername, duplicatePassword, restartOffline: !noRestartOffline, flapMs: flapMs === undefined ? undefined : Number(flapMs) });
  console.log(`simulator running: gateway=${values.gateway}${duplicateGateway ? ` + duplicate gateway ${duplicateGateway}` : ''} scenario=${values.scenario} interval=${values.interval}s`);
  const stop = () => sim.stop().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
