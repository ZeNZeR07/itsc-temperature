// Flashes Tasmota through esp-web-tools' flash() (the same code its install dialog uses) so the page can show progress and Thai errors:
// the library's own dialog keeps its failures to itself, in English. Errors are FlashFailure(code) with a Thai text in messages.js.

const ERROR_CODES = {
  failed_initialize: 'flash_init_failed',
  not_supported: 'flash_unsupported',
  failed_firmware_download: 'flash_download_failed',
  write_failed: 'flash_write_failed',
};

export class FlashFailure extends Error {
  constructor(code, { step = null, detail = null } = {}) {
    super(code);
    this.code = code;
    this.step = step; // the last stage reached: initializing | preparing | erasing | writing
    this.detail = detail;
  }
}

const textOf = (v) => (v == null ? null : v instanceof Error ? v.message : String(v));
const isBusy = (err) => err?.name === 'InvalidStateError' || /already open|in use|busy|access denied/i.test(err?.message ?? '');

async function defaultFlash(...args) {
  const { flash } = await import('esp-web-tools/dist/flash.js'); // big (esptool-js): loaded only when someone flashes
  return flash(...args);
}

async function defaultLoadManifest(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`manifest ${res.status}`);
  return res.json();
}

// onProgress({ step, percent|null, message }). Resolves { chip } once the board has been written and reset.
export async function runFlash({ port, manifestUrl, eraseFirst = false, onProgress = () => {}, flashFn = defaultFlash, loadManifest = defaultLoadManifest }) {
  let manifest;
  try {
    manifest = await loadManifest(manifestUrl);
  } catch (err) {
    throw new FlashFailure('flash_manifest_failed', { detail: textOf(err) });
  }
  let step = null;
  let chip = null;
  let finished = false;
  let failure = null;
  const onEvent = (e) => {
    if (e.chipFamily && e.chipFamily !== 'Unknown Chip') chip = e.chipFamily;
    if (e.state === 'error') {
      failure = new FlashFailure(ERROR_CODES[e.details?.error] ?? 'flash_failed', { step, detail: textOf(e.details?.details) ?? e.message });
      return;
    }
    step = e.state;
    if (e.state === 'finished') finished = true;
    onProgress({ step: e.state, percent: e.details?.percentage ?? null, message: e.message });
  };
  try {
    await flashFn(onEvent, port, manifestUrl, manifest, eraseFirst);
  } catch (err) {
    throw new FlashFailure(isBusy(err) ? 'port_busy' : 'flash_failed', { step, detail: textOf(err) });
  }
  if (failure) throw failure;
  if (!finished) throw new FlashFailure('flash_failed', { step });
  return { chip };
}
