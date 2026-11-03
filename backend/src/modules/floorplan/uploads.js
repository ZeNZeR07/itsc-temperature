import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const MB = 1024 * 1024;

// Each kind: DB column, size cap, and a magic-byte sniffer returning { ext, mime } or null.
export const KINDS = {
  plan2d: {
    column: 'plan2d_path',
    maxBytes: 10 * MB,
    sniff(buf) {
      if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
        return { ext: 'png', mime: 'image/png' };
      }
      if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        return { ext: 'jpg', mime: 'image/jpeg' };
      }
      return null;
    },
  },
  model3d: {
    column: 'model3d_path',
    maxBytes: 30 * MB,
    sniff(buf) {
      return buf.length >= 4 && buf.toString('latin1', 0, 4) === 'glTF'
        ? { ext: 'glb', mime: 'model/gltf-binary' } : null;
    },
  },
};

const MIME_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', glb: 'model/gltf-binary' };

export function createUploadStore(dataDir) {
  const dir = path.resolve(dataDir, 'uploads');
  // Only bare filenames are ever stored; basename() keeps a tampered DB value inside `dir`.
  const resolve = (name) => path.join(dir, path.basename(name));

  return {
    save(buf, ext) {
      fs.mkdirSync(dir, { recursive: true });
      const name = `${crypto.randomUUID()}.${ext}`;
      fs.writeFileSync(resolve(name), buf);
      return name;
    },
    remove(name) {
      if (name) fs.rmSync(resolve(name), { force: true });
    },
    pathOf: (name) => resolve(name),
    exists: (name) => Boolean(name) && fs.existsSync(resolve(name)),
    mimeOf: (name) => MIME_BY_EXT[path.extname(name).slice(1).toLowerCase()] ?? 'application/octet-stream',
  };
}
