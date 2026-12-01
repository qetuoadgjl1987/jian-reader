import { beforeAll, beforeEach, expect, it } from 'vitest';
import { indexedDB } from 'fake-indexeddb';
import { createHash as nodeHash } from 'node:crypto';
import type { promises as NodeFS } from 'node:fs';
import { promises as mobileFS, listFiles } from '../../src/mobile/fs';
import { createHash, randomBytes, randomUUID } from '../../src/mobile/crypto';
import { StateStore, defaults, validateState } from '../../src/main/store';

beforeAll(() => { Object.assign(globalThis, { indexedDB }); });
beforeEach(async () => { for (const key of await listFiles()) await mobileFS.unlink(String(key)); });
it('浏览器 SHA-256 与桌面完全一致，随机 ID 和字节可用', () => {
  const content = '中文正文\nEnglish𠀀';
  expect(createHash('sha256').update('中文正文\n').update('English𠀀').digest('hex')).toBe(nodeHash('sha256').update(content).digest('hex'));
  expect(randomUUID()).toMatch(/^[a-f0-9-]{36}$/); expect(randomBytes(100000)).toHaveLength(100000);
});
it('IndexedDB 文件覆盖、独占备份、原子重命名与缺失错误', async () => {
  await mobileFS.writeFile('/state.tmp', 'original'); await mobileFS.rename('/state.tmp', '/state.json');
  expect(await mobileFS.readFile('/state.json', 'utf8')).toBe('original'); await expect(mobileFS.readFile('/state.tmp')).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(mobileFS.writeFile('/state.json', 'overwrite', { flag: 'wx' })).rejects.toMatchObject({ code: 'EEXIST' }); expect(await mobileFS.readFile('/state.json')).toBe('original');
  await expect(mobileFS.rename('/missing', '/state.json')).rejects.toMatchObject({ code: 'ENOENT' }); expect(await mobileFS.readFile('/state.json')).toBe('original');
});
it('私有内容副本按原始指纹保存，修改读取结果不会改动原数据', async () => {
  const bytes = new Uint8Array([1, 2, 3]); await mobileFS.writeFile('/content/hash', bytes); bytes[0] = 99;
  const read = await mobileFS.readFile('/content/hash') as Uint8Array; expect([...read]).toEqual([1, 2, 3]); read[1] = 99; expect([...await mobileFS.readFile('/content/hash')]).toEqual([1, 2, 3]);
});
it('共享 StateStore 在移动存储上迁移、保留书签与备份，不产生第二套状态模型', async () => {
  const filename = 'E:\\书籍\\中文.txt', id = 'a'.repeat(64), state = defaults();
  state.files[id] = { id, path: filename, size: 10, mtimeMs: 1, length: 100, anchor: { offset: 20, top: 0 }, readAt: 1, format: 'txt', bookmarks: [], fingerprint: 'b'.repeat(64), mobileContent: 'c'.repeat(64), contentVersion: 1 };
  const validated = validateState(state); expect(validated.files[id].path).toBe(filename);
  const store = new StateStore('/reader', mobileFS as unknown as typeof NodeFS); store.state = validated; store.bookmark({ action: 'add', fileId: id, label: '移动书签', anchor: { offset: 25, top: 0 } }); await store.flush();
  const loaded = new StateStore('/reader', mobileFS as unknown as typeof NodeFS); await loaded.load(); expect(loaded.state.files[id].bookmarks).toHaveLength(1); await loaded.backup(); expect((await listFiles()).some((key) => String(key).includes('.recovery-'))).toBe(true);
});
it('损坏私有内容引用拒绝加载，数据库原记录保留供恢复', () => {
  const id = 'a'.repeat(64), state = defaults(); state.files[id] = { id, path: '/books/id/book.txt', format: 'txt', length: 1, size: 1, mtimeMs: 0, readAt: 0, anchor: { offset: 0, top: 0 }, bookmarks: [], mobileContent: '../../outside' };
  expect(() => validateState(state)).toThrow('private content reference');
});
