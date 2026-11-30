import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
it('Windows 图标含从 16 到 256 像素的有效 PNG 帧', () => {
  const bytes = readFileSync('assets/icon.ico');
  expect(bytes.readUInt16LE(0)).toBe(0); expect(bytes.readUInt16LE(2)).toBe(1);
  expect(bytes.readUInt16LE(4)).toBe(6);
  for (let i = 0; i < 6; i++) {
    const entry = 6 + i * 16, size = bytes.readUInt32LE(entry + 8), offset = bytes.readUInt32LE(entry + 12);
    expect(offset + size).toBeLessThanOrEqual(bytes.length);
    expect(bytes.subarray(offset, offset + 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(bytes.readUInt32BE(offset + 16)).toBe([256, 128, 64, 48, 32, 16][i]);
  }
});
