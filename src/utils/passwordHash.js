import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const KEY_LENGTH = 64;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, KEY_LENGTH);
  return `scrypt$${salt}$${hash.toString('hex')}`;
}

export async function verifyPassword(password, storedValue) {
  if (typeof password !== 'string' || typeof storedValue !== 'string') {
    return { matches: false, needsUpgrade: false };
  }

  const [algorithm, salt, storedHash] = storedValue.split('$');
  if (algorithm === 'scrypt' && salt && storedHash) {
    const expectedHash = Buffer.from(storedHash, 'hex');
    if (expectedHash.length !== KEY_LENGTH) {
      return { matches: false, needsUpgrade: false };
    }

    const candidateHash = await scrypt(password, salt, KEY_LENGTH);
    return {
      matches: crypto.timingSafeEqual(candidateHash, expectedHash),
      needsUpgrade: false
    };
  }

  const candidate = Buffer.from(password);
  const legacyValue = Buffer.from(storedValue);
  return {
    matches: candidate.length === legacyValue.length
      && crypto.timingSafeEqual(candidate, legacyValue),
    needsUpgrade: true
  };
}
