import { createServer } from 'node:net';
import { pathToFileURL } from 'node:url';
import { Aedes } from 'aedes';

// Development-only MQTT broker. Production uses Mosquitto (infra/mosquitto).
//
// `auth` (optional) switches on the same rules Mosquitto enforces: { authenticate(username, password) -> principal | null,
// canPublish(principal, topic), canSubscribe(principal, filter) }. Without it the broker is open, so `npm run dev:all` keeps
// working. A client that publishes where it may not is disconnected (aedes' behaviour; Mosquitto silently drops the message).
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
    opts.authorizePublish = (client, packet, callback) => {
      if (auth.canPublish(client.principal, packet.topic)) return callback(null);
      callback(new Error(`publish to ${packet.topic} not allowed`));
    };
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // MQTT_AUTH_DB=<path of the app's sqlite file> turns on username/password + ACL, reading the gateways' password hashes from it
  // (set the backend's own login with MQTT_AUTH_BACKEND_USER / MQTT_AUTH_BACKEND_PASSWORD, the same as MQTT_USERNAME / MQTT_PASSWORD).
  let auth = null;
  if (process.env.MQTT_AUTH_DB) {
    const { createDbMqttAuth } = await import('../../backend/src/modules/gatewayauth/dbAuth.js');
    auth = createDbMqttAuth({
      dbPath: process.env.MQTT_AUTH_DB,
      backendUser: process.env.MQTT_AUTH_BACKEND_USER,
      backendPassword: process.env.MQTT_AUTH_BACKEND_PASSWORD,
    });
  }
  const b = await startDevBroker({ port: Number(process.env.MQTT_PORT ?? 1883), auth });
  console.log(`dev MQTT broker listening on 127.0.0.1:${b.port}${auth ? ' (username/password + ACL ON)' : ' (open, no auth)'}`);
  const stop = () => b.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
