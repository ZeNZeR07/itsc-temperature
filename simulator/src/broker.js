import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Aedes } from 'aedes';

// Development-only MQTT broker. Production uses Mosquitto (infra/mosquitto).
//
// `auth` (optional) switches on the same rules Mosquitto enforces: { authenticate(username, password) -> principal | null,
// canPublish(principal, topic), canSubscribe(principal, filter) }. Without it the broker is open, so `npm run dev:all` keeps
// working. A message published where the client may not is silently dropped (same as Mosquitto); the client stays connected.
// aedes copies the packet after authorizePublish (a property/Symbol on it is lost), so a denied message is re-addressed to this topic,
// which no client may subscribe to, and authorizeForward drops it as well.
const DENIED_TOPIC = '$denied';

export async function startDevBroker({ port = 1883, host = '127.0.0.1', auth = null } = {}) {
  const opts = {};
  if (auth) {
    opts.authenticate = (client, username, password, callback) => {
      const principal = auth.authenticate(username, password);
      if (!principal) {
        const err = new Error('bad username or password');
        err.returnCode = 4;
        return callback(err, false);
      }
      client.principal = principal;
      callback(null, true);
    };
    // A forbidden publish is DROPPED, the client stays connected — like Mosquitto. (Failing the callback makes aedes disconnect the
    // client: Tasmota publishes tasmota/discovery/... on every connect, so a real gateway went Offline/Online every second.)
    // The packet is let through but re-addressed: never stored as retained and never forwarded to any subscriber.
    opts.authorizePublish = (client, packet, callback) => {
      if (!auth.canPublish(client.principal, packet.topic)) {
        packet.topic = DENIED_TOPIC;
        packet.retain = false;
      }
      callback(null);
    };
    opts.authorizeForward = (client, packet) => (packet.topic === DENIED_TOPIC ? null : packet);
    opts.authorizeSubscribe = (client, sub, callback) => {
      callback(null, auth.canSubscribe(client.principal, sub.topic) ? sub : null);
    };
  }
  const aedes = await Aedes.createBroker(opts);
  const server = createServer(aedes.handle);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  return {
    port: server.address().port,
    async close() {
      await new Promise((resolve) => aedes.close(resolve));
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

// Settings of the dev broker from the environment (repo-root .env is preloaded by `npm run dev:broker`):
//   MQTT_BIND_HOST  where to listen — 127.0.0.1 (default, this PC only) or 0.0.0.0 so real ESP32 gateways on the LAN / hotspot can connect
//   MQTT_PORT       default 1883
//   MQTT_AUTH_DB    the app's sqlite file → username/password + ACL ON (a relative path is taken from the repo root)
//   MQTT_AUTH_BACKEND_USER / MQTT_AUTH_BACKEND_PASSWORD   the backend's own login (= MQTT_USERNAME / MQTT_PASSWORD of the backend)
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export function brokerOptionsFromEnv(env = process.env) {
  return {
    host: env.MQTT_BIND_HOST || '127.0.0.1',
    port: Number(env.MQTT_PORT ?? 1883),
    authDb: env.MQTT_AUTH_DB ? path.resolve(REPO_ROOT, env.MQTT_AUTH_DB) : null,
    backendUser: env.MQTT_AUTH_BACKEND_USER,
    backendPassword: env.MQTT_AUTH_BACKEND_PASSWORD,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // MQTT_AUTH_DB=<path of the app's sqlite file> turns on username/password + ACL, reading the gateways' password hashes from it
  // (set the backend's own login with MQTT_AUTH_BACKEND_USER / MQTT_AUTH_BACKEND_PASSWORD, the same as MQTT_USERNAME / MQTT_PASSWORD).
  const opts = brokerOptionsFromEnv();
  let auth = null;
  if (opts.authDb) {
    const { createDbMqttAuth } = await import('../../backend/src/modules/gatewayauth/dbAuth.js');
    auth = createDbMqttAuth({ dbPath: opts.authDb, backendUser: opts.backendUser, backendPassword: opts.backendPassword });
  }
  if (opts.host !== '127.0.0.1' && !auth) console.warn('WARNING: the broker is reachable from the network WITHOUT passwords — set MQTT_AUTH_DB (docs/gateway-install.md)');
  const b = await startDevBroker({ host: opts.host, port: opts.port, auth });
  console.log(`dev MQTT broker listening on ${opts.host}:${b.port}${auth ? ' (username/password + ACL ON)' : ' (open, no auth)'}`);
  const stop = () => b.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
