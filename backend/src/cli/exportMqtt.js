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
// Re-running keeps the backend's line (added once with  mosquitto_passwd -b <out>/passwd <MQTT_USERNAME> <MQTT_PASSWORD>)
// and any other non-gateway user; when MQTT_PASSWORD is set in .env the backend line is written (hashed) for you.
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
    const devices = createDevicesRepo(db, { clock: systemClock });
    const gateways = devices.listGatewayMqtt();
    const passwdFile = path.join(values.out, 'passwd');
    const existingPasswd = fs.existsSync(passwdFile) ? fs.readFileSync(passwdFile, 'utf8') : '';
    const backendUser = config.mqttUsername || 'backend';
    const { passwd, acl } = renderMosquittoFiles({
      gateways, backendUser, backendPassword: config.mqttPassword || '', existingPasswd,
    });
    fs.mkdirSync(values.out, { recursive: true });
    fs.writeFileSync(passwdFile, passwd, { mode: 0o600 });
    fs.writeFileSync(path.join(values.out, 'acl'), acl);
    devices.markMqttPendingExported(); // a pending MQTT password change is now the only password in the file (see the gateway page)
    const lines = passwd.split('\n').filter(Boolean);
    stdout.write(`wrote ${lines.length} user(s) to ${passwdFile} and the ACL to ${path.join(values.out, 'acl')}\n`);
    if (lines.some((l) => l.startsWith(`${backendUser}:`))) {
      stdout.write('next: restart Mosquitto\n');
    } else {
      stdout.write(`next: mosquitto_passwd -b ${passwdFile} ${backendUser} <MQTT_PASSWORD> (or set MQTT_PASSWORD in .env and export again), then restart Mosquitto\n`);
    }
    return 0;
  } finally {
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await exportMqttCli(process.argv.slice(2));
}
