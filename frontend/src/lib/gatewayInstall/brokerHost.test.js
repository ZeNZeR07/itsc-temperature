import { test, expect } from 'vitest';
import { defaultBrokerHost } from './brokerHost.js';

test('a saved address wins; otherwise the host name of the page when a board could use it', () => {
  expect(defaultBrokerHost({ saved: '10.1.2.3', hostname: '192.168.1.5' })).toBe('10.1.2.3');
  expect(defaultBrokerHost({ saved: '', hostname: '192.168.1.5' })).toBe('192.168.1.5');
  expect(defaultBrokerHost({ saved: undefined, hostname: 'itsc-server' })).toBe('itsc-server');
});

test('localhost, 127.x, ::1 and .local are never pre-filled (a board cannot reach them): the field stays empty', () => {
  for (const hostname of ['localhost', '127.0.0.1', '[::1]', 'pc.local', '']) expect(defaultBrokerHost({ saved: '', hostname }), hostname).toBe('');
  expect(defaultBrokerHost({ saved: 'localhost', hostname: 'localhost' })).toBe(''); // an old install remembered "localhost"
  expect(defaultBrokerHost({ saved: 'localhost', hostname: '192.168.1.5' })).toBe('192.168.1.5');
});
