import { test, expect, vi } from 'vitest';
import { runFlash, FlashFailure } from './flashSession.js';
import { installErrorMessage } from './messages.js';

const manifest = { name: 'Tasmota', builds: [{ chipFamily: 'ESP32', parts: [{ path: '/api/firmware/x.bin', offset: 0 }] }] };
const port = { getInfo: () => ({}) };
const loadManifest = async () => manifest;

// a fake esp-web-tools flash(): replays the events it would send
const flashWith = (events, { throws } = {}) => vi.fn(async (onEvent) => {
  for (const e of events) onEvent(e);
  if (throws) throw throws;
});

test('happy path: progress events become {step, percent}; the manifest and the erase choice are passed on', async () => {
  const seen = [];
  const flashFn = flashWith([
    { state: 'initializing', message: 'Initializing...' },
    { state: 'initializing', message: 'Initialized. Found ESP32', chipFamily: 'ESP32' },
    { state: 'preparing', message: 'x' },
    { state: 'erasing', message: 'Erasing' },
    { state: 'writing', message: 'p', details: { percentage: 40 } },
    { state: 'writing', message: 'p', details: { percentage: 100 } },
    { state: 'finished', message: 'All done!' },
  ]);
  const r = await runFlash({ port, manifestUrl: '/m', eraseFirst: true, onProgress: (p) => seen.push(p), flashFn, loadManifest });
  expect(flashFn).toHaveBeenCalledWith(expect.any(Function), port, '/m', manifest, true);
  expect(r).toEqual({ chip: 'ESP32' });
  expect(seen.map((p) => p.step)).toEqual(['initializing', 'initializing', 'preparing', 'erasing', 'writing', 'writing', 'finished']);
  expect(seen.find((p) => p.percent === 40)).toBeTruthy();
});

test.each([
  ['failed_initialize', 'flash_init_failed', 'initializing'],
  ['not_supported', 'flash_unsupported', 'initializing'],
  ['failed_firmware_download', 'flash_download_failed', 'preparing'],
  ['write_failed', 'flash_write_failed', 'writing'],
])('error event %s -> Thai code %s, with the step that failed', async (error, code, lastStep) => {
  const flashFn = flashWith([
    { state: lastStep, message: 'go', details: { percentage: 3 } },
    { state: 'error', message: 'English text from the library', details: { error, details: new Error('boom: timeout') } },
  ]);
  const err = await runFlash({ port, manifestUrl: '/m', flashFn, loadManifest }).catch((e) => e);
  expect(err).toBeInstanceOf(FlashFailure);
  expect(err.code).toBe(code);
  expect(err.step).toBe(lastStep);
  expect(err.detail).toContain('boom');
  expect(installErrorMessage(err.code)).toMatch(/[ก-๙]/); // a Thai message exists for every code
  expect(installErrorMessage(err.code)).not.toBe(installErrorMessage('nonexistent'));
});

test('the flash call ends without "finished" or an error -> flash_failed', async () => {
  const err = await runFlash({ port, manifestUrl: '/m', flashFn: flashWith([{ state: 'writing', message: 'p', details: { percentage: 5 } }]), loadManifest }).catch((e) => e);
  expect(err.code).toBe('flash_failed');
  expect(err.step).toBe('writing');
});

test('a port that is already open (another tab / program) -> port_busy; other exceptions -> flash_failed with the text as detail', async () => {
  const busy = Object.assign(new Error("Failed to execute 'open' on 'SerialPort': The port is already open."), { name: 'InvalidStateError' });
  expect((await runFlash({ port, manifestUrl: '/m', flashFn: flashWith([], { throws: busy }), loadManifest }).catch((e) => e)).code).toBe('port_busy');
  const other = (await runFlash({ port, manifestUrl: '/m', flashFn: flashWith([], { throws: new Error('weird') }), loadManifest }).catch((e) => e));
  expect(other.code).toBe('flash_failed');
  expect(other.detail).toContain('weird');
});

test('the manifest cannot be loaded -> flash_manifest_failed and nothing is flashed', async () => {
  const flashFn = flashWith([]);
  const err = await runFlash({ port, manifestUrl: '/m', flashFn, loadManifest: async () => { throw new Error('404'); } }).catch((e) => e);
  expect(err.code).toBe('flash_manifest_failed');
  expect(flashFn).not.toHaveBeenCalled();
});
