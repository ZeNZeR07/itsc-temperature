import crypto from 'node:crypto';
import { verifyMqttPassword } from './password.js';

const NAME = /^[A-Za-z0-9_-]{1,64}$/;
const digest = (v) => crypto.createHash('sha256').update(v).digest();

// lookupHash(username) -> stored gateway hash (or an array of them: current + pending password) | null (read on every connect, so a regenerated password applies to the next
// connection). backend = { username, password } of the ingest client from .env, or null. Returns { kind, name } or null.
export function createMqttAuthenticator({ lookupHash, backend = null }) {
  return {
    authenticate(username, password) {
      if (typeof username !== 'string' || !NAME.test(username) || password === undefined || password === null) return null;
      const pw = Buffer.isBuffer(password) ? password : Buffer.from(String(password));
      if (backend?.username && username === backend.username) {
        // the backend's name is reserved: it always uses the configured password, never a gateway row
        const ok = backend.password ? crypto.timingSafeEqual(digest(pw), digest(backend.password)) : false;
        return ok ? { kind: 'backend', name: username } : null;
      }
      const stored = lookupHash(username);
      const hashes = Array.isArray(stored) ? stored : [stored];
      return hashes.some((h) => h && verifyMqttPassword(pw, h)) ? { kind: 'gateway', name: username } : null;
    },
  };
}
