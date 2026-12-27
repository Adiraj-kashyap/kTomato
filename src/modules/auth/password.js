import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt); // async runs on another thread, so other requests continue
const KEY_BYTES = 64;
const NO_USER = `${'00'.repeat(16)}:${'00'.repeat(KEY_BYTES)}`;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scryptAsync(password, salt, KEY_BYTES)).toString('hex')}`;
}

// An unknown email still costs one scrypt, so response time does not reveal which emails exist.
export async function verifyPassword(password, stored) {
  const [salt, key] = (stored ?? NO_USER).split(':').map((hex) => Buffer.from(hex, 'hex'));
  const same = timingSafeEqual(key, await scryptAsync(password, salt, KEY_BYTES));
  return same && Boolean(stored);
}
