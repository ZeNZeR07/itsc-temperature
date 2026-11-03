import mqtt from 'mqtt';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { buildSensorPayload } from './payload.js';
import { SCENARIOS, DEFAULT_SENSORS } from './scenarios.js';

export async function startSimulator({ url, gateway, scenario = 'normal', interval = 60, username, password }) {
  const scenarioFn = SCENARIOS[scenario];
  if (!scenarioFn) throw new Error(`Unknown scenario "${scenario}". Choose one of: ${Object.keys(SCENARIOS).join(', ')}`);
  if (!(interval > 0)) throw new Error('interval must be > 0 seconds');

  const lwtTopic = `tele/${gateway}/LWT`;
  const sensorTopic = `tele/${gateway}/SENSOR`;
  const client = await mqtt.connectAsync(url, {
    username,
    password,
    will: { topic: lwtTopic, payload: Buffer.from('Offline'), retain: true, qos: 1 },
  });
  await client.publishAsync(lwtTopic, 'Online', { retain: true, qos: 1 });

  // Simulated time advances by `interval` seconds per tick so scenarios behave as if per real minute.
  let tick = 0;
  const publishOnce = async () => {
    const tMin = (tick++ * interval) / 60;
    const states = scenarioFn(tMin, DEFAULT_SENSORS);
    await client.publishAsync(sensorTopic, buildSensorPayload(states, new Date()), { qos: 1 });
  };
  await publishOnce();
  const timer = setInterval(() => {
    publishOnce().catch((err) => console.error('publish failed:', err.message));
  }, interval * 1000);

  return {
    async stop() {
      clearInterval(timer);
      try {
        await client.publishAsync(lwtTopic, 'Offline', { retain: true, qos: 1 });
      } catch { /* connection may already be gone */ }
      await client.endAsync();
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
    },
  });
  const sim = await startSimulator({ ...values, interval: Number(values.interval) });
  console.log(`simulator running: gateway=${values.gateway} scenario=${values.scenario} interval=${values.interval}s`);
  const stop = () => sim.stop().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
