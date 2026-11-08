import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../core/config.js';
import { openDb, runMigrations } from '../core/db.js';
import { systemClock } from '../core/clock.js';
import { createDevicesRepo } from '../modules/devices/repo.js';
import { renderMosquittoFiles } from '../modules/gatewayauth/export.js';

// Production (Mosquitto): writes `passwd` and `acl` for every gateway that has an MQTT password in the admin page.
//   npm run export-mqtt -w backend -- --out ../infra/mosquitto
// The backend's own login is added separately:  mosquitto_passwd -b <out>/passwd <MQTT_USERNAME> <MQTT_PASSWORD>
export async function exportMqttCli(argv, env = process.env, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  let values;
  try {
    ({ values } = parseArgs({ args: argv, options: { out: { type: 'string' } }, strict: true }));
  } catch (err) {
    stdout.write(`${err.message}\n`);
    return 1;
  }
  if (!values.out) {
    stdout.write('Usage: export-mqtt --out <folder for passwd and acl>\n');
    return 1;
  }
  const config = loadConfig(env);
  const db = openDb(config.dbPath);
  try {
    runMigrations(db);
    const gateways = createDevicesRepo(db, { clock: systemClock }).listGatewayMqtt();
    const { passwd, acl } = renderMosquittoFiles({ gateways, backendUser: config.mqttUsername || 'backend' });
    fs.mkdirSync(values.out, { recursive: true });
    fs.writeFileSync(path.join(values.out, 'passwd'), passwd, { mode: 0o600 });
    fs.writeFileSync(path.join(values.out, 'acl'), acl);
    const n = passwd.split('\n').filter(Boolean).length;
    stdout.write(`wrote ${n} gateway(s) to ${path.join(values.out, 'passwd')} and the ACL to ${path.join(values.out, 'acl')}\n`);
    stdout.write(`next: mosquitto_passwd -b ${path.join(values.out, 'passwd')} ${config.mqttUsername || 'backend'} <MQTT_PASSWORD>, then restart Mosquitto\n`);
    return 0;
  } finally {
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await exportMqttCli(process.argv.slice(2));
}
