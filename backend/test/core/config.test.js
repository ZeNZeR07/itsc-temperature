import { test, expect } from 'vitest';
import { loadConfig } from '../../src/core/config.js';

test('defaults', () => {
  const c = loadConfig({});
  expect(c).toMatchObject({ nodeEnv: 'development', port: 3001, dbPath: 'data/itsc.sqlite', cookieSecure: true, logLevel: 'info' });
});

test('COOKIE_SECURE=false disables secure cookie', () => expect(loadConfig({ COOKIE_SECURE: 'false' }).cookieSecure).toBe(false));

test('invalid PORT throws naming the variable', () => expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/));

test('production requires https PUBLIC_BASE_URL', () =>
  expect(() => loadConfig({ NODE_ENV: 'production', PUBLIC_BASE_URL: 'http://x' })).toThrow(/PUBLIC_BASE_URL/));
