import crypto from 'node:crypto';

// Gateway MQTT passwords are random (never chosen by a person), so the stored form is Mosquitto 2.x's own
// PBKDF2-SHA512 format `$7$<iterations>$<base64 salt>$<base64 hash>`: the same value can go into Mosquitto's password file
// (see export.js) and into the dev broker's check, and the plain password is never stored.
const ITERATIONS = 101; // Mosquitto's default (the password has ~144 bits of entropy, so the KDF cost is not what protects it)
const SALT_BYTES = 12;
const HASH_BYTES = 64;
const FORMAT = /^\$7\$(\d{1,7})\$([A-Za-z0-9+/]+={0,2})\$([A-Za-z0-9+/]+={0,2})$/;

export function generateMqttPassword() {
  return crypto.randomBytes(18).toString('base64url'); // 24 chars, [A-Za-z0-9_-]
}

export function hashMqttPassword(password) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const hash = crypto.pbkdf2Sync(String(password), salt, ITERATIONS, HASH_BYTES, 'sha512');
  return `$7$${ITERATIONS}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyMqttPassword(password, stored) {
  if (typeof stored !== 'string' || password === undefined || password === null || password.length === 0) return false;
  const m = FORMAT.exec(stored);
  if (!m) return false;
  const iterations = Number(m[1]);
  if (iterations < 1 || iterations > 1_000_000) return false;
  const salt = Buffer.from(m[2], 'base64');
  const want = Buffer.from(m[3], 'base64');
  if (!salt.length || want.length !== HASH_BYTES) return false;
  const got = crypto.pbkdf2Sync(Buffer.isBuffer(password) ? password : String(password), salt, iterations, HASH_BYTES, 'sha512');
  return crypto.timingSafeEqual(got, want);
}
