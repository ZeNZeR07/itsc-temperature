import { test, expect } from 'vitest';
import { loadConfig } from '../../src/core/config.js';

test('defaults', () => {
  const c = loadConfig({});
  expect(c).toMatchObject({ nodeEnv: 'development', port: 3001, dbPath: 'data/itsc.sqlite', cookieSecure: true, logLevel: 'info' });
});

test('COOKIE_SECURE=false disables secure cookie', () => expect(loadConfig({ COOKIE_SECURE: 'false' }).cookieSecure).toBe(false));

test('runtime config defaults', () => {
  const c = loadConfig({});
  expect(c).toMatchObject({
    mqttUrl: 'mqtt://127.0.0.1:1883', dataDir: 'data', timezone: 'Asia/Bangkok', mqttEnabled: true,
  });
  expect(c.mqttUsername).toBeUndefined();
  expect(c.telegramBotToken).toBeUndefined();
});

test('MQTT_ENABLED=false disables mqtt', () => expect(loadConfig({ MQTT_ENABLED: 'false' }).mqttEnabled).toBe(false));

test('invalid PORT throws naming the variable', () => expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/));

test('production allows http PUBLIC_BASE_URL only for localhost (local e2e runs)', () => {
  expect(loadConfig({ NODE_ENV: 'production', PUBLIC_BASE_URL: 'http://localhost:3999' }).publicBaseUrl).toBe('http://localhost:3999');
  expect(loadConfig({ NODE_ENV: 'production', PUBLIC_BASE_URL: 'http://127.0.0.1:3999' }).nodeEnv).toBe('production');
  expect(() => loadConfig({ NODE_ENV: 'production', PUBLIC_BASE_URL: 'http://localhost.evil.com' })).toThrow(/PUBLIC_BASE_URL/);
});

test('production requires https PUBLIC_BASE_URL', () =>
  expect(() => loadConfig({ NODE_ENV: 'production', PUBLIC_BASE_URL: 'http://x' })).toThrow(/PUBLIC_BASE_URL/));

test('FIRMWARE_PUBLIC_URL (where gateways download their firmware update) defaults to PUBLIC_BASE_URL, without a trailing slash', () => {
  expect(loadConfig({ PUBLIC_BASE_URL: 'http://localhost:5173/' }).firmwarePublicUrl).toBe('http://localhost:5173');
  expect(loadConfig({ FIRMWARE_PUBLIC_URL: 'http://10.1.2.3:3001/' }).firmwarePublicUrl).toBe('http://10.1.2.3:3001');
  expect(() => loadConfig({ FIRMWARE_PUBLIC_URL: 'not a url' })).toThrow(/FIRMWARE_PUBLIC_URL/);
});
