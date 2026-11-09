import { test, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createFirmwareStore, PINNED_FIRMWARE } from '../../../src/modules/gatewayfw/store.js';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fw-'));

function fixture() {
  const dir = tmp();
  const factory = Buffer.from('factory-image');
  const ota = Buffer.from('ota-image!');
  const pinned = {
    version: '1.2.3',
    files: {
      factory: { name: 'f.factory.bin', size: factory.length, sha256: sha(factory), url: 'x' },
      ota: { name: 'f.bin', size: ota.length, sha256: sha(ota), url: 'y' },
    },
  };
  return { dir, factory, ota, pinned, store: createFirmwareStore({ dir, pinned }) };
}

test('the pinned release is Tasmota 16.0.0 with 64-hex checksums for the factory and the OTA image', () => {
  expect(PINNED_FIRMWARE.version).toBe('16.0.0');
  for (const f of Object.values(PINNED_FIRMWARE.files)) {
    expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(f.url).toContain('release-16.0.0');
    expect(f.size).toBeGreaterThan(1_000_000);
  }
  expect(PINNED_FIRMWARE.files.factory.name).toBe('tasmota32-bluetooth.factory.bin');
  expect(PINNED_FIRMWARE.files.ota.name).toBe('tasmota32-bluetooth.bin');
});

test('nothing is available until the files exist; then both are, and only by their pinned names', () => {
  const { dir, factory, ota, store } = fixture();
  expect(store.status()).toEqual({ version: '1.2.3', factoryReady: false, otaReady: false });
  expect(store.resolve('f.bin')).toBeNull();
  fs.writeFileSync(path.join(dir, 'f.factory.bin'), factory);
  fs.writeFileSync(path.join(dir, 'f.bin'), ota);
  expect(store.status()).toEqual({ version: '1.2.3', factoryReady: true, otaReady: true });
  expect(store.resolve('f.bin')).toBe(path.join(dir, 'f.bin'));
  expect(store.resolve('../f.bin')).toBeNull();
  expect(store.resolve('other.bin')).toBeNull();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a file with the right size but the wrong content (or a truncated one) is refused', () => {
  const { dir, factory, ota, store } = fixture();
  fs.writeFileSync(path.join(dir, 'f.factory.bin'), Buffer.from('FACTORY-IMAGE')); // same length, other bytes
  fs.writeFileSync(path.join(dir, 'f.bin'), ota.subarray(0, 3));
  expect(store.status()).toMatchObject({ factoryReady: false, otaReady: false });
  fs.writeFileSync(path.join(dir, 'f.factory.bin'), factory); // fixed later: picked up again
  expect(store.status().factoryReady).toBe(true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('fetchFirmware saves a file only when its checksum matches the pinned one', async () => {
  const { fetchFirmware } = await import('../../../src/cli/fetchFirmware.js');
  const { dir, factory, ota, pinned } = fixture();
  const bodies = { x: factory, y: ota };
  const ok = async (u) => ({ ok: true, arrayBuffer: async () => bodies[u] });
  await fetchFirmware({ dir, pinned, fetchFn: ok, log() {} });
  expect(fs.readFileSync(path.join(dir, 'f.bin'))).toEqual(ota);
  fs.rmSync(path.join(dir, 'f.bin'));
  const evil = async () => ({ ok: true, arrayBuffer: async () => Buffer.from('0123456789') });
  await expect(fetchFirmware({ dir, pinned, fetchFn: evil, log() {} })).rejects.toThrow('checksum mismatch');
  expect(fs.existsSync(path.join(dir, 'f.bin'))).toBe(false);
  await expect(fetchFirmware({ dir, pinned, fetchFn: async () => ({ ok: false, status: 404 }), log() {} })).rejects.toThrow('404');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('resolve() returns an ABSOLUTE path even when the store dir is relative (res.sendFile rejects relative paths → 500)', () => {
  const { factory, pinned } = fixture();
  const dir = fs.mkdtempSync(path.join(process.cwd(), '.tmp-fwstore-')); // same drive as cwd → a real relative path
  fs.writeFileSync(path.join(dir, 'f.factory.bin'), factory);
  const rel = path.relative(process.cwd(), dir); // like the real config: path.join('data', 'firmware')
  expect(path.isAbsolute(rel)).toBe(false);
  let file;
  try {
    file = createFirmwareStore({ dir: rel, pinned }).resolve('f.factory.bin');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  expect(file).not.toBeNull();
  expect(path.isAbsolute(file)).toBe(true);
});
