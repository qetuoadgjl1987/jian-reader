import path from 'node:path';
import { createHash } from 'node:crypto';
export function normalizedPath(value: string): string {
  const resolved = path.normalize(path.resolve(value));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}
export function fileId(value: string): string { return createHash('sha256').update(normalizedPath(value)).digest('hex'); }
