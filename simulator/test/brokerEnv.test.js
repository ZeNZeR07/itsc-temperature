import { test, expect } from 'vitest';
import path from 'node:path';
import { brokerOptionsFromEnv } from '../src/broker.js';

test('defaults: localhost only, port 1883, no auth', () => {
  expect(brokerOptionsFromEnv({})).toEqual({ host: '127.0.0.1', port: 1883, authDb: null, backendUser: undefined, backendPassword: undefined });
});

test('MQTT_BIND_HOST / MQTT_PORT open the broker to the network (e.g. 0.0.0.0 for a real ESP32 gateway)', () => {
  const o = brokerOptionsFromEnv({ MQTT_BIND_HOST: '0.0.0.0', MQTT_PORT: '1884' });
  expect(o.host).toBe('0.0.0.0');
  expect(o.port).toBe(1884);
});

test('MQTT_AUTH_DB turns auth on; a relative path is resolved from the repo root (same file as the backend DB_PATH)', () => {
  const root = path.resolve(import.meta.dirname, '..', '..');
  const o = brokerOptionsFromEnv({ MQTT_AUTH_DB: 'backend/data/itsc.sqlite', MQTT_AUTH_BACKEND_USER: 'itsc_backend', MQTT_AUTH_BACKEND_PASSWORD: 'x' });
  expect(o.authDb).toBe(path.join(root, 'backend', 'data', 'itsc.sqlite'));
  expect(o.backendUser).toBe('itsc_backend');
  expect(brokerOptionsFromEnv({ MQTT_AUTH_DB: 'C:/abs/itsc.sqlite' }).authDb).toBe(path.resolve('C:/abs/itsc.sqlite'));
});
