import { test, expect } from 'vitest';
import { hashMqttPassword, verifyMqttPassword, generateMqttPassword } from '../../../src/modules/gatewayauth/password.js';
import { canPublish, canSubscribe } from '../../../src/modules/gatewayauth/acl.js';
import { createMqttAuthenticator } from '../../../src/modules/gatewayauth/authenticator.js';
import { renderMosquittoFiles } from '../../../src/modules/gatewayauth/export.js';

test('generateMqttPassword is long, url-safe and unique', () => {
  const a = generateMqttPassword();
  const b = generateMqttPassword();
  expect(a).toMatch(/^[A-Za-z0-9_-]{24,}$/);
  expect(a).not.toBe(b);
});

test('hash is salted, mosquitto-style ($7$) and verifies only the right password', () => {
  const h1 = hashMqttPassword('s3cret-pass');
  const h2 = hashMqttPassword('s3cret-pass');
  expect(h1).toMatch(/^\$7\$101\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  expect(h1).not.toBe(h2);
  expect(h1).not.toContain('s3cret-pass');
  expect(verifyMqttPassword('s3cret-pass', h1)).toBe(true);
  expect(verifyMqttPassword('s3cret-pasS', h1)).toBe(false);
  expect(verifyMqttPassword('', h1)).toBe(false);
});

test('verify never throws on a malformed hash', () => {
  for (const bad of [null, undefined, '', 'plain', '$7$101$$', '$6$1$a$b', '$7$x$a$b']) expect(verifyMqttPassword('x', bad)).toBe(false);
});

const gw = { kind: 'gateway', name: 'esp32_lab1' };
const backend = { kind: 'backend', name: 'backend' };

test('a gateway may publish only under tele/<its own name>/', () => {
  expect(canPublish(gw, 'tele/esp32_lab1/SENSOR')).toBe(true);
  expect(canPublish(gw, 'tele/esp32_lab1/LWT')).toBe(true);
  expect(canPublish(gw, 'tele/esp32_lab2/SENSOR')).toBe(false); // another gateway's topic
  expect(canPublish(gw, 'tele/esp32_lab1')).toBe(false); // no sub-topic
  expect(canPublish(gw, 'tele/esp32_lab10/SENSOR')).toBe(false); // prefix trick
  expect(canPublish(gw, 'tele/esp32_lab1/../esp32_lab2/SENSOR')).toBe(false);
  expect(canPublish(gw, 'cmnd/esp32_lab1/POWER')).toBe(false);
  expect(canPublish(gw, 'stat/esp32_lab1/RESULT')).toBe(true); // Tasmota's reply to a command (t14)
  expect(canPublish(gw, 'stat/esp32_lab1/STATUS0')).toBe(true);
  expect(canPublish(gw, 'stat/esp32_lab2/RESULT')).toBe(false); // another gateway's replies
  expect(canPublish(gw, 'stat/esp32_lab1/#')).toBe(false);
  expect(canPublish(gw, 'stat/esp32_lab1/../esp32_lab2/RESULT')).toBe(false);
  expect(canPublish(gw, '$SYS/x')).toBe(false);
});

test('a gateway may read only its own cmnd/ topics; the backend reads tele/ + stat/ and sends cmnd/<gateway>/<Command> only', () => {
  expect(canSubscribe(gw, 'cmnd/esp32_lab1/#')).toBe(true);
  expect(canSubscribe(gw, 'cmnd/esp32_lab1/POWER')).toBe(true);
  expect(canSubscribe(gw, 'cmnd/esp32_lab2/#')).toBe(false);
  expect(canSubscribe(gw, 'cmnd/+/#')).toBe(false);
  expect(canSubscribe(gw, '#')).toBe(false);
  expect(canSubscribe(gw, 'tele/#')).toBe(false);
  expect(canSubscribe(backend, 'tele/+/SENSOR')).toBe(true);
  expect(canSubscribe(backend, 'tele/#')).toBe(true);
  expect(canSubscribe(backend, '#')).toBe(false);
  expect(canSubscribe(backend, 'stat/+/RESULT')).toBe(true);
  expect(canSubscribe(backend, 'cmnd/#')).toBe(false);
  expect(canPublish(backend, 'tele/esp32_lab1/SENSOR')).toBe(false);
  expect(canPublish(backend, 'stat/esp32_lab1/RESULT')).toBe(false);
  expect(canPublish(backend, 'cmnd/esp32_lab1/TelePeriod')).toBe(true);
  expect(canPublish(backend, 'cmnd/esp32_lab1/Status')).toBe(true);
  expect(canPublish(backend, 'cmnd/esp32_lab1')).toBe(false);
  expect(canPublish(backend, 'cmnd/+/Restart')).toBe(false);
  expect(canPublish(backend, 'cmnd/esp32_lab1/a/b')).toBe(false);
  expect(canPublish(backend, 'cmnd/../x/Restart')).toBe(false);
  expect(canPublish(null, 'tele/x/SENSOR')).toBe(false);
  expect(canSubscribe(null, 'tele/#')).toBe(false);
});

function auth(over = {}) {
  const hashes = { esp32_lab1: hashMqttPassword('gw-pass') };
  return createMqttAuthenticator({ lookupHash: (u) => hashes[u] ?? null, backend: { username: 'backend', password: 'be-pass' }, ...over });
}

test('authenticate: right gateway password and backend password pass; everything else is refused', () => {
  const a = auth();
  expect(a.authenticate('esp32_lab1', 'gw-pass')).toEqual({ kind: 'gateway', name: 'esp32_lab1' });
  expect(a.authenticate('backend', 'be-pass')).toEqual({ kind: 'backend', name: 'backend' });
  expect(a.authenticate('esp32_lab1', 'nope')).toBeNull();
  expect(a.authenticate('esp32_lab1', Buffer.from('gw-pass'))).toEqual({ kind: 'gateway', name: 'esp32_lab1' });
  expect(a.authenticate('backend', 'gw-pass')).toBeNull();
  expect(a.authenticate('unknown', 'gw-pass')).toBeNull(); // gateway without a password
  expect(a.authenticate(undefined, undefined)).toBeNull();
  expect(a.authenticate('esp32_lab1', undefined)).toBeNull();
  expect(a.authenticate('../x', 'gw-pass')).toBeNull();
});

test('the backend name always uses the configured password, never a gateway row', () => {
  const rowForBackend = (u) => (u === 'backend' ? hashMqttPassword('x') : null);
  expect(auth({ backend: null, lookupHash: rowForBackend }).authenticate('backend', 'x')).toEqual({ kind: 'gateway', name: 'backend' });
  expect(auth({ lookupHash: rowForBackend }).authenticate('backend', 'x')).toBeNull();
});

test('renderMosquittoFiles: passwd lines with hashes and an acl with the backend + %u patterns', () => {
  const { passwd, acl } = renderMosquittoFiles({
    gateways: [{ topic: 'esp32_lab1', hash: '$7$101$c2FsdA==$aGFzaA==' }, { topic: 'esp32_lab2', hash: null }],
    backendUser: 'backend',
  });
  expect(passwd).toBe('esp32_lab1:$7$101$c2FsdA==$aGFzaA==\n');
  expect(acl).toContain('user backend');
  expect(acl).toContain('topic read tele/#');
  expect(acl).toContain('topic read stat/#');
  expect(acl).toContain('topic write cmnd/#');
  expect(acl).toContain('pattern write tele/%u/#');
  expect(acl).toContain('pattern write stat/%u/#');
  expect(acl).toContain('pattern read cmnd/%u/#');
});

test('renderMosquittoFiles keeps non-gateway lines (the backend user) from the existing passwd and drops stale gateway lines', () => {
  const { passwd } = renderMosquittoFiles({
    gateways: [{ topic: 'esp32_lab1', hash: '$7$101$bmV3$bmV3' }, { topic: 'esp32_lab2', hash: null }],
    backendUser: 'backend',
    existingPasswd: 'backend:$7$101$b2xk$b2xk\nesp32_lab1:$7$101$b2xk$b2xk\nesp32_lab2:$7$101$b2xk$b2xk\nother:$7$101$b3Ro$b3Ro\n\n',
  });
  expect(passwd.trim().split('\n').sort()).toEqual([
    'backend:$7$101$b2xk$b2xk', 'esp32_lab1:$7$101$bmV3$bmV3', 'other:$7$101$b3Ro$b3Ro',
  ]);
});

test('renderMosquittoFiles writes the backend line from backendPassword (hashed, replacing an old one)', () => {
  const { passwd } = renderMosquittoFiles({
    gateways: [], backendUser: 'backend', backendPassword: 'be-secret', existingPasswd: 'backend:$7$101$b2xk$b2xk\n',
  });
  const lines = passwd.trim().split('\n');
  expect(lines).toHaveLength(1);
  expect(lines[0].startsWith('backend:$7$101$')).toBe(true);
  expect(lines[0]).not.toContain('be-secret');
  expect(verifyMqttPassword('be-secret', lines[0].slice('backend:'.length))).toBe(true);
});

test('lookupHash may return several hashes (current + pending): either password logs in', () => {
  const a = createMqttAuthenticator({ lookupHash: () => [hashMqttPassword('old-pw'), hashMqttPassword('new-pw')] });
  expect(a.authenticate('gw', 'old-pw')).toEqual({ kind: 'gateway', name: 'gw' });
  expect(a.authenticate('gw', 'new-pw')).toEqual({ kind: 'gateway', name: 'gw' });
  expect(a.authenticate('gw', 'third')).toBeNull();
});

test('onPendingMatch is called only when the PENDING password (second hash) logged in, never for the current one', () => {
  const seen = [];
  const a = createMqttAuthenticator({ lookupHash: () => [hashMqttPassword('old-pw'), hashMqttPassword('new-pw')], onPendingMatch: (u) => seen.push(u) });
  expect(a.authenticate('gw', 'old-pw')).toEqual({ kind: 'gateway', name: 'gw' });
  expect(seen).toEqual([]);
  expect(a.authenticate('gw', 'third')).toBeNull();
  expect(seen).toEqual([]);
  expect(a.authenticate('gw', 'new-pw')).toEqual({ kind: 'gateway', name: 'gw' });
  expect(seen).toEqual(['gw']);
});
