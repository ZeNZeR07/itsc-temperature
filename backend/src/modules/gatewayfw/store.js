import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// The Tasmota build every gateway is flashed with / upgraded to. Pinned and tested together with this release of the system:
// bump it only after trying the new build on a real ESP32 + pvvx sensor, and update docs/gateway-install.md with the same values.
// Source: https://ota.tasmota.com/tasmota32/release-16.0.0/ (identical file on the GitHub release v16.0.0).
//   factory = full image for a blank board (web flashing, offset 0) · ota = update image for "Upgrade" from the gateway page
export const PINNED_FIRMWARE = {
  version: '16.0.0',
  files: {
    factory: {
      name: 'tasmota32-bluetooth.factory.bin',
      size: 2749872,
      sha256: '0818451e1041dd105df1af25a9bd6b4b8f1a8c3fdffaa4f1205443b5277510bd',
      url: 'https://ota.tasmota.com/tasmota32/release-16.0.0/tasmota32-bluetooth.factory.bin',
    },
    ota: {
      name: 'tasmota32-bluetooth.bin',
      size: 1832368,
      sha256: 'dde19a7b99bfbc5fa3490f66728417c0a2f1be83a383699bf595f5c80b993513',
      url: 'https://ota.tasmota.com/tasmota32/release-16.0.0/tasmota32-bluetooth.bin',
    },
  },
};

// Files live in <DATA_DIR>/firmware (not in git: ~4.5 MB; fetched by `npm run fetch-firmware -w backend`). A file counts as available
// only when its size and SHA-256 match the pinned values (checked once per file version, then cached).
export function createFirmwareStore({ dir, pinned = PINNED_FIRMWARE }) {
  // absolute: express res.sendFile() rejects a relative path (DATA_DIR defaults to the relative "data") with a 500
  dir = path.resolve(dir);
  const byName = new Map(Object.entries(pinned.files).map(([kind, f]) => [f.name, { kind, ...f }]));
  const cache = new Map(); // path -> { sig, ok }

  function sha256File(file) {
    const h = crypto.createHash('sha256');
    h.update(fs.readFileSync(file));
    return h.digest('hex');
  }

  function verified(f) {
    const file = path.join(dir, f.name);
    let st;
    try { st = fs.statSync(file); } catch { return null; }
    if (!st.isFile() || st.size !== f.size) return null;
    const sig = `${st.size}:${st.mtimeMs}`;
    const hit = cache.get(file);
    if (hit?.sig === sig) return hit.ok ? file : null;
    const ok = sha256File(file) === f.sha256;
    cache.set(file, { sig, ok });
    return ok ? file : null;
  }

  return {
    version: pinned.version,
    dir,
    names: () => [...byName.keys()],
    // absolute path of a pinned file by its public name, or null (unknown name / missing / wrong checksum)
    resolve(name) {
      const f = byName.get(name);
      return f ? verified(f) : null;
    },
    file: (kind) => pinned.files[kind],
    status() {
      return {
        version: pinned.version,
        factoryReady: Boolean(verified(pinned.files.factory)),
        otaReady: Boolean(verified(pinned.files.ota)),
      };
    },
  };
}
