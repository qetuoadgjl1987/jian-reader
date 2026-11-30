import { expect, it } from 'vitest';
import { blockAt, clampAnchor } from '../../src/core/position';
import { fileId, normalizedPath } from '../../src/main/identity';
import path from 'node:path';
it('锚点为有限且有界的 UTF-16 字符索引', () => {
  expect(clampAnchor({ offset: 5.9, top: -12 }, 10)).toEqual({ offset: 5, top: -12 });
  expect(clampAnchor({ offset: Infinity, top: NaN }, 10)).toEqual({ offset: 0, top: 0 });
  expect(clampAnchor({ offset: 999, top: 9999 }, 0)).toEqual({ offset: 0, top: 2000 });
  expect(clampAnchor(null, 4)).toEqual({ offset: 0, top: 0 });
  expect(clampAnchor({ offset: -10, top: -9999 }, 100)).toEqual({ offset: 0, top: -2000 });
});
it('块边界定位采用后一个块，并处理首尾偏移', () => {
  const blocks = [{ start: 0, end: 8 }, { start: 8, end: 16 }, { start: 16, end: 17 }];
  for (const [offset, expected] of [[0, 0], [7, 0], [8, 1], [15, 1], [16, 2], [100, 2]]) expect(blockAt(blocks, offset)).toBe(expected);
});
it('同名不同目录有不同身份；规范化路径有相同身份', () => {
  expect(fileId(path.resolve('a/book.txt'))).not.toBe(fileId(path.resolve('b/book.txt')));
  expect(fileId(path.resolve('a/../book.txt'))).toBe(fileId(path.resolve('book.txt')));
  if (process.platform === 'win32') expect(fileId('C:\\Books\\Book.TXT')).toBe(fileId('c:\\books\\book.txt'));
  expect(path.isAbsolute(normalizedPath('book.txt'))).toBe(true);
});
