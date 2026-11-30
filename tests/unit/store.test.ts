import { afterEach, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaults, StateStore, validateState, validFont } from '../../src/main/store';
import { fileId } from '../../src/main/identity';
import { FONT } from '../../src/shared/types';
const directories: string[] = [];
async function directory() { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jian-unit-')); directories.push(dir); return dir; }
afterEach(async () => { for (const dir of directories.splice(0)) await fs.rm(dir, { recursive: true, force: true }); });
function record(name: string) { const filename = path.resolve(name); return { id: fileId(filename), path: filename, size: 400, mtimeMs: 100, length: 200, anchor: { offset: 0, top: 0 }, readAt: 1 }; }
it('字号配置范围、步长、默认值一致且拒绝非法输入', () => {
  expect(validFont(FONT.initial)).toBe(true);
  expect(validFont(FONT.min)).toBe(true); expect(validFont(FONT.max)).toBe(true);
  for (const item of [13, 33, 15, NaN, '20', null]) expect(validFont(item)).toBe(false);
});
it('串行原子写入、跨启动恢复与按文件隔离；不保存正文', async () => {
  const dir = await directory(), store = new StateStore(dir); await store.load();
  expect(store.state).toEqual(defaults());
  const a = record('a/book.txt'), b = record('b/book.txt');
  store.opened(a); store.update({ fontSize: 22, position: { id: a.id, anchor: { offset: 150, top: -3 } } });
  const first = store.flush();
  store.opened(b); store.update({ fontSize: 24, position: { id: b.id, anchor: { offset: 70, top: 2 } } });
  // A delayed update for A updates A, never the current B.
  store.update({ fontSize: 24, position: { id: a.id, anchor: { offset: 170, top: 1 } } });
  await Promise.all([first, store.flush(), store.flush()]);
  const restored = new StateStore(dir); await restored.load();
  expect(restored.state.fontSize).toBe(24); expect(restored.state.recent?.id).toBe(b.id);
  expect(restored.state.files[a.id].anchor.offset).toBe(170); expect(restored.state.files[b.id].anchor.offset).toBe(70);
  const json = await fs.readFile(store.filename, 'utf8'); expect(json).not.toContain('blocks'); expect(json).not.toContain('text');
  expect(await fs.readdir(dir)).toEqual(['state.json']);
});
it('损坏 JSON 或不支持的数据版本会保留异常文件并使用默认设置', async () => {
  const dir = await directory();
  await fs.writeFile(path.join(dir, 'state.json'), '{broken');
  const store = new StateStore(dir); await store.load();
  expect(store.warning).toContain('损坏'); expect(store.state).toEqual(defaults());
  expect((await fs.readdir(dir)).some((name) => name.startsWith('state.json.corrupt-'))).toBe(true);
  await store.flush(); expect(JSON.parse(await fs.readFile(store.filename, 'utf8'))).toEqual(defaults());
  expect(() => validateState({ ...defaults(), schemaVersion: 2 })).toThrow();
});
it('校验记录身份、范围和锚点，未知文件不能写入', async () => {
  const store = new StateStore(await directory()), a = record('a.txt'); store.opened(a);
  expect(() => store.update({ fontSize: 21 })).toThrow();
  expect(() => store.update({ fontSize: 20, position: { id: 'unknown', anchor: { offset: 2, top: 0 } } })).toThrow();
  expect(() => validateState({ ...store.state, files: { wrong: a } })).toThrow();
  expect(() => validateState({ ...store.state, files: { [a.id]: { ...a, length: -1 } } })).toThrow();
  const state = validateState({ ...store.state, files: { [a.id]: { ...a, anchor: { offset: 9000, top: -9000 } } } });
  expect(state.files[a.id].anchor).toEqual({ offset: 199, top: -2000 });
});
it('写入失败保留内存状态、正式文件不受影响且可重试', async () => {
  const dir = await directory(); const writeFile = vi.fn(fs.writeFile.bind(fs));
  const store = new StateStore(dir, { ...fs, writeFile } as typeof fs); await store.flush();
  store.update({ fontSize: 24 });
  writeFile.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));
  await expect(store.flush()).rejects.toThrow('denied');
  expect(store.state.fontSize).toBe(24); expect(JSON.parse(await fs.readFile(store.filename, 'utf8')).fontSize).toBe(20);
  await store.flush(); expect(JSON.parse(await fs.readFile(store.filename, 'utf8')).fontSize).toBe(24);
});
it('无法备份损坏文件时，不覆盖原始文件', async () => {
  const dir = await directory(); await fs.writeFile(path.join(dir, 'state.json'), 'bad-original');
  const store = new StateStore(dir, { ...fs, rename: vi.fn().mockRejectedValue(new Error('denied')) } as typeof fs);
  await store.load(); expect(store.warning).toContain('备份');
  await expect(store.flush()).rejects.toThrow('backed up');
  expect(await fs.readFile(store.filename, 'utf8')).toBe('bad-original');
});
