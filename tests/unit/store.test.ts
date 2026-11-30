import { afterEach, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaults, StateStore, validateState, validFont } from '../../src/main/store';
import { fileId } from '../../src/main/identity';
import { FONT, type FileRecord } from '../../src/shared/types';
const directories: string[] = [];
async function directory() { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jian-unit-')); directories.push(dir); return dir; }
afterEach(async () => { for (const dir of directories.splice(0)) await fs.rm(dir, { recursive: true, force: true }); });
function record(name: string): FileRecord { const filename = path.resolve(name); return { id: fileId(filename), path: filename, size: 400, mtimeMs: 100, length: 200, anchor: { offset: 0, top: 0 }, readAt: 1, format: 'txt', bookmarks: [] }; }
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
  expect(() => validateState({ ...defaults(), schemaVersion: 99 })).toThrow();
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
it('旧版状态无损迁移为书库，字号、最近书籍和进度保持不变', async () => {
  const dir = await directory(), a = record('legacy.txt');
  a.anchor = { offset: 123, top: -5 };
  const { format, bookmarks, ...old } = a;
  await fs.writeFile(path.join(dir, 'state.json'), JSON.stringify({ schemaVersion: 1, fontSize: 24, recent: { id: a.id, path: a.path }, files: { [a.id]: old } }));
  const store = new StateStore(dir); await store.load();
  expect(store.warning).toBeUndefined(); expect(store.state.schemaVersion).toBe(3); expect(store.state.fontSize).toBe(24);
  expect((await fs.readdir(dir)).some((name) => name.startsWith('state.json.v1-backup-'))).toBe(true);
  expect(store.library()[0]).toMatchObject({ name: 'legacy.txt', format: 'txt', anchor: a.anchor, bookmarks: [] });
  expect(store.state.preferences.sidebarVisible).toBe(true);
});
it('书签分别保存、去重、删除；界面偏好和计时状态跨启动持久化', async () => {
  const dir = await directory(), store = new StateStore(dir), a = record('a.txt'), b = record('b.pdf'); b.format = 'pdf'; b.length = 3;
  store.opened(a); store.opened(b);
  store.bookmark({ action: 'add', fileId: a.id, anchor: { offset: 88, top: -2 }, label: '难忘的文字' });
  store.bookmark({ action: 'add', fileId: a.id, anchor: { offset: 88, top: -1 }, label: '重复位置' });
  store.bookmark({ action: 'add', fileId: b.id, anchor: { offset: 2, top: 0.75 }, label: '第三页' });
  expect(store.state.files[a.id].bookmarks).toHaveLength(1); expect(store.state.files[b.id].bookmarks[0].anchor.top).toBe(0.75);
  store.preferences({ sidebarVisible: false, pdfScale: 1.2 }); store.state.timer = { elapsedMs: 3456, alarmAt: Date.now() + 60000 }; await store.flush();
  const restored = new StateStore(dir); await restored.load(); expect(restored.state.preferences).toEqual({ ...defaults().preferences, sidebarVisible: false, pdfScale: 1.2 }); expect(restored.state.timer).toEqual(store.state.timer);
  const mark = restored.state.files[a.id].bookmarks[0]; restored.bookmark({ action: 'remove', fileId: a.id, bookmarkId: mark.id });
  expect(restored.state.files[a.id].bookmarks).toHaveLength(0); expect(restored.state.files[b.id].bookmarks).toHaveLength(1);
  for (const input of [{ action: 'add', fileId: 'unknown', anchor: { offset: 1, top: 0 }, label: 'x' }, { action: 'add', fileId: a.id, anchor: { offset: NaN, top: 0 }, label: 'x' }, { action: 'remove', fileId: a.id, bookmarkId: 'unknown' }]) expect(() => store.bookmark(input)).toThrow();
  expect(() => store.preferences({ pdfScale: 20 })).toThrow(); expect(() => store.preferences({ sidebarVisible: 'no' })).toThrow();
});
it('PDF 页数只允许更新已知 PDF，书签与存储偏好会严格校验', async () => {
  const store = new StateStore(await directory()), a = record('a.txt'), pdf = record('pages.pdf'); pdf.format = 'pdf'; pdf.length = 1;
  store.opened(a); store.opened(pdf); store.update({ fontSize: 20, position: { id: pdf.id, anchor: { offset: 2, top: 0.4 }, pageCount: 3 } });
  expect(store.state.files[pdf.id].length).toBe(3); expect(store.state.files[pdf.id].anchor).toEqual({ offset: 2, top: 0.4 });
  expect(() => store.update({ fontSize: 20, position: { id: a.id, anchor: { offset: 0, top: 0 }, pageCount: 2 } })).toThrow();
  expect(() => store.update({ fontSize: 20, position: { id: pdf.id, anchor: { offset: 0, top: 0 }, pageCount: 0 } })).toThrow();
});
it('不接受损坏的计时、偏好或书签状态', () => {
  for (const altered of [
    { ...defaults(), timer: { elapsedMs: -1, alarmAt: null } },
    { ...defaults(), preferences: { sidebarVisible: true, pdfScale: 999 } },
    { ...defaults(), timer: { elapsedMs: 0, alarmAt: 'tomorrow' } }
  ]) expect(() => validateState(altered)).toThrow();
  const a = record('a.txt'); a.bookmarks = [{ id: 'id', label: '', createdAt: 1, anchor: { offset: 0, top: 0 } }];
  expect(() => validateState({ ...defaults(), files: { [a.id]: a } })).toThrow();
});
