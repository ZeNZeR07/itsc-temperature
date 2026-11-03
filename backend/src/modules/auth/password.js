import bcrypt from 'bcrypt';

export const BCRYPT_ROUNDS = 12;

export function hashPassword(plain, rounds = BCRYPT_ROUNDS) {
  return bcrypt.hash(plain, rounds);
}

export async function verifyPassword(plain, hash) {
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}
