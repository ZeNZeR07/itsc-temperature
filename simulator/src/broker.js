import { createServer } from 'node:net';
import { pathToFileURL } from 'node:url';
import { Aedes } from 'aedes';

// Development-only MQTT broker (no auth). Production uses Mosquitto.
export async function startDevBroker({ port = 1883, host = '127.0.0.1' } = {}) {
  const aedes = await Aedes.createBroker();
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
  const b = await startDevBroker({ port: Number(process.env.MQTT_PORT ?? 1883) });
  console.log(`dev MQTT broker listening on 127.0.0.1:${b.port}`);
  const stop = () => b.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
