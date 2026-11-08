import { test, expect } from 'vitest';
import { detectInstallSupport } from './capabilities.js';

const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

test('Chrome/Edge desktop on https or localhost can install', () => {
  expect(detectInstallSupport({ nav: { serial: {}, userAgent: chrome }, isSecureContext: true })).toEqual({ ok: true, code: null, message: null });
});

test('no Web Serial (Firefox, Safari, iOS) -> explains to use Chrome/Edge on a computer', () => {
  const r = detectInstallSupport({ nav: { userAgent: 'Mozilla/5.0 Firefox/130.0' }, isSecureContext: true });
  expect(r.ok).toBe(false);
  expect(r.code).toBe('no_serial');
  expect(r.message).toContain('Chrome');
  expect(r.message).toContain('Edge');
});

test('Android Chrome has no usable serial port for this -> mobile message', () => {
  const r = detectInstallSupport({ nav: { serial: {}, userAgent: `${chrome} Mobile Android` }, isSecureContext: true });
  expect(r).toMatchObject({ ok: false, code: 'mobile' });
});

test('plain http on a normal address is not a secure context -> explains HTTPS or localhost', () => {
  const r = detectInstallSupport({ nav: { serial: {}, userAgent: chrome }, isSecureContext: false });
  expect(r).toMatchObject({ ok: false, code: 'insecure' });
  expect(r.message).toContain('HTTPS');
  expect(r.message).toContain('localhost');
});

test('insecure is reported before missing serial when both are true (the fix is the same page address)', () => {
  expect(detectInstallSupport({ nav: { userAgent: chrome }, isSecureContext: false }).code).toBe('insecure');
});
