import { Buffer } from 'buffer';
import { sha256 } from '@noble/hashes/sha2.js';
export function randomUUID() { return globalThis.crypto.randomUUID(); }
export function randomBytes(size: number) { const bytes = new Uint8Array(size); for (let at = 0; at < size; at += 65536) globalThis.crypto.getRandomValues(bytes.subarray(at, at + 65536)); return Buffer.from(bytes); }
export function createHash(algorithm: string) {
  if (algorithm !== 'sha256') throw new Error('Unsupported hash');
  const hash = sha256.create();
  return { update(value: string | Uint8Array) { hash.update(typeof value === 'string' ? new TextEncoder().encode(value) : value); return this; }, digest(encoding?: string) { const result = Buffer.from(hash.digest()); return encoding === 'hex' ? result.toString('hex') : result; } };
}
export default { randomUUID, randomBytes, createHash };
