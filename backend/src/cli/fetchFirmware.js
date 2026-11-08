import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { PINNED_FIRMWARE } from '../modules/gatewayfw/store.js';

// Downloads the pinned Tasmota build(s) into <dir> and refuses any file whose SHA-256 differs from the pinned value.
// Usage: npm run fetch-firmware -w backend           (dir = DATA_DIR/firmware, DATA_DIR from .env)
export async function fetchFirmware({ dir, pinned = PINNED_FIRMWARE, fetchFn = fetch, log = console.log }) {
  fs.mkdirSync(dir, { recursive: true });
  const done = [];
  for (const f of Object.values(pinned.files)) {
    const target = path.join(dir, f.name);
    if (fs.existsSync(target) && crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex') === f.sha256) {
      log(`ok (already there): ${f.name}`);
      done.push(f.name);
      continue;
    }
    log(`downloading ${f.url}`);
    const res = await fetchFn(f.url);
    if (!res.ok) throw new Error(`download failed (${res.status}): ${f.url}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const got = crypto.createHash('sha256').update(buf).digest('hex');
    if (buf.length !== f.size || got !== f.sha256) {
      throw new Error(`checksum mismatch for ${f.name}: expected ${f.sha256} (${f.size} bytes), got ${got} (${buf.length} bytes) - file NOT saved`);
    }
    const tmp = `${target}.part`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, target);
    log(`saved ${f.name} (${buf.length} bytes, sha256 ${got})`);
    done.push(f.name);
  }
  return done;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = path.join(process.env.DATA_DIR || 'data', 'firmware');
  fetchFirmware({ dir }).then(
    () => console.log(`firmware ${PINNED_FIRMWARE.version} ready in ${path.resolve(dir)}`),
    (err) => { console.error(err.message); process.exit(1); },
  );
}
