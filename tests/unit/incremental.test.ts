import { expect, it, afterEach, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { StateStore, defaults, validateState } from '../../src/main/store';
import { fileId } from '../../src/main/identity';
import { detectChapters, mapLegacyAnchors, NavigationHistory, fitPdfScale } from '../../src/core/navigation';
import { searchText } from '../../src/core/search';
import { readEpub } from '../../src/core/epub';
import { epubEntries } from '../fixtures/books';

const directories: string[] = [];
async function directory() { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jian-new-unit-')); directories.push(dir); return dir; }
afterEach(async () => { for (const dir of directories.splice(0)) await fs.rm(dir, { recursive: true, force: true }); });
function record(filename = 'sample.txt') { const full = path.resolve(filename); return { id: fileId(full), path: full, format: 'txt' as const, size: 100, mtimeMs: 1, length: 100, readAt: 1, anchor: { offset: 30, top: -2 }, bookmarks: [{ id: 'mark', label: '原书签', createdAt: 1, anchor: { offset: 20, top: 1 } }] }; }

it('旧版 2 状态迁移先备份，保留所有记录并添加主题及 PDF 模式默认值', async () => {
  const dir = await directory(), book = record();
  const old = { ...defaults(), schemaVersion: 2, files: { [book.id]: book }, preferences: { sidebarVisible: false, pdfScale: 1.4 } };
  await fs.writeFile(path.join(dir, 'state.json'), JSON.stringify(old));
  const store = new StateStore(dir); await store.load(); await store.flush();
  expect(store.state.files[book.id].bookmarks).toEqual(book.bookmarks);
  expect(store.state.preferences).toMatchObject({ theme: 'light', pdfMode: 'manual', pdfScale: 1.4, sidebarVisible: false });
  const backup = (await fs.readdir(dir)).find((name) => name.startsWith('state.json.v2-backup-'))!;
  expect(JSON.parse(await fs.readFile(path.join(dir, backup), 'utf8'))).toEqual(old);
});
it('明确重置与移除先写恢复副本；失败时原状态和计时对象不变', async () => {
  const dir = await directory(), writeFile = vi.fn(fs.writeFile.bind(fs)), store = new StateStore(dir, { ...fs, writeFile } as typeof fs), book = record();
  store.opened(book); await store.flush(); const timer = store.state.timer;
  writeFile.mockRejectedValueOnce(new Error('backup denied'));
  await expect(store.manage({ action: 'reset', fileId: book.id })).rejects.toThrow('backup denied');
  expect(store.state.files[book.id].bookmarks).toHaveLength(1);
  await store.manage({ action: 'reset', fileId: book.id });
  expect(store.state.files[book.id].anchor.offset).toBe(0); expect(store.state.files[book.id].bookmarks).toEqual([]);
  const backups = (await fs.readdir(dir)).filter((name) => name.includes('.recovery-'));
  const backed = JSON.parse(await fs.readFile(path.join(dir, backups[0]), 'utf8')); expect(backed.files[book.id].bookmarks).toHaveLength(1);
  writeFile.mockImplementationOnce(fs.writeFile.bind(fs)).mockRejectedValueOnce(new Error('flush denied'));
  await expect(store.manage({ action: 'remove', fileId: book.id })).rejects.toThrow('flush denied');
  expect(store.state.files[book.id]).toBeDefined(); expect(store.state.timer).toBe(timer);
  await store.manage({ action: 'remove', fileId: book.id }); expect(store.state.recent).toBeNull(); expect(store.library()).toEqual([]);
});
it('逻辑书籍 ID 允许重新关联路径；重复路径、非法偏好和伪造 ID 被拒绝', () => {
  const book = record(), renamed = { ...book, path: path.resolve('moved.txt') };
  expect(validateState({ ...defaults(), recent: { id: book.id, path: renamed.path }, files: { [book.id]: renamed } }).files[book.id].anchor.offset).toBe(30);
  const duplicate = { ...record('other.txt'), path: renamed.path };
  expect(() => validateState({ ...defaults(), files: { [book.id]: renamed, [duplicate.id]: duplicate } })).toThrow('Duplicate');
  const store = new StateStore('unused');
  for (const input of [{ theme: 'script' }, { lineHeight: 9 }, { readingWidth: 999 }, { pdfMode: 'bad' }, { txtChapters: 1 }, { arbitraryPath: 'secret' }, { constructor: 'bad' }]) expect(() => store.preferences(input)).toThrow();
  expect(store.record('__proto__')).toBeUndefined(); expect(() => store.bookmark({ action: 'add', fileId: '__proto__', anchor: { offset: 0, top: 0 }, label: 'bad' })).toThrow();
});
it('操作写入失败只回滚所属书籍，不覆盖期间新打开的其他书', async () => {
  const dir = await directory(), first = record('first.txt'), other = record('other.txt');
  let store: StateStore;
  store = new StateStore(dir, { ...fs, rename: async () => { store.opened(other); throw new Error('write denied'); } } as typeof fs);
  store.opened(first);
  await expect(store.manage({ action: 'remove', fileId: first.id })).rejects.toThrow('write denied');
  expect(store.state.files[first.id].bookmarks).toHaveLength(1);
  expect(store.state.files[other.id]).toEqual(other); expect(store.state.recent?.id).toBe(other.id);
});
it('TXT 章节仅匹配标题，字符目标准确；EPUB 旧锚点只允许可证明的空白迁移', () => {
  const text = '前言\n第一章 初见\n普通正文：第一章故事\nChapter 2 Wind\n第00005段：不是章节';
  const toc = detectChapters([{ start: 0, end: text.length, text }]);
  expect(toc.map((entry) => entry.title)).toEqual(['前言', '第一章 初见', 'Chapter 2 Wind']);
  expect(text.slice(toc[1].anchor.offset)).toMatch(/^第一章/);
  expect(mapLegacyAnchors('甲\n\n乙 丙', '甲 乙\n丙\n\n', [{ offset: 3, top: -2 }])).toEqual([{ offset: 2, top: -2 }]);
  expect(mapLegacyAnchors('原内容', '新内容', [{ offset: 1, top: 0 }])).toBeNull();
});
it('搜索跨虚拟块和处理分片，保留原 UTF-16 偏移，支持取消及字面符号', async () => {
  const source = `${'甲'.repeat(65535)}风起风起İ TEXT [a]`;
  expect(await searchText(source, '风起')).toEqual([{ offset: 65535, length: 2 }, { offset: 65537, length: 2 }]);
  expect(await searchText(source, 'text')).toEqual([{ offset: source.indexOf('TEXT'), length: 4 }]);
  expect(await searchText(source, '[a]')).toEqual([{ offset: source.indexOf('[a]'), length: 3 }]);
  const repeated = 'a'.repeat(65540), across = await searchText(repeated, 'aaa'); expect(across).toHaveLength(Math.floor(repeated.length / 3)); expect(across.at(-1)?.offset).toBe(65535);
  expect(await searchText(source, '甲', () => true)).toEqual([]); expect(await searchText(source, '')).toEqual([]);
});
it('阅读跳转历史按书隔离并有界；PDF 自动适应不受手动缩放范围限制', () => {
  const history = new NavigationHistory(); history.push('a', { offset: 100, top: -3 }); history.push('b', { offset: 8, top: 0 }); history.push('a', { offset: 200, top: 0 });
  expect(history.pop('a')?.offset).toBe(200); expect(history.pop('a')?.offset).toBe(100); expect(history.has('a')).toBe(false); expect(history.pop('b')?.offset).toBe(8);
  for (let i = 0; i < 150; i++) history.push('a', { offset: i, top: 0 });
  for (let i = 149; i >= 50; i--) expect(history.pop('a')?.offset).toBe(i);
  expect(history.pop('a')).toBeUndefined();
  expect(fitPdfScale('width', 900, 600, 2, 1.5)).toBe(1); expect(fitPdfScale('page', 900, 600, 2, 1.5)).toBe(0.3); expect(fitPdfScale('manual', 900, 600, 2, 1.5)).toBe(1.5);
});
it('EPUB 2 NCX 层级及 fragment 目标可映射，无目录时保持空列表', async () => {
  const entries = epubEntries() as Record<string, Uint8Array>;
  entries['OEBPS/book.opf'] = strToU8(new TextDecoder().decode(entries['OEBPS/book.opf']).replace('<manifest>', '<manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'));
  entries['OEBPS/one.xhtml'] = strToU8('<html><body><h1 id="a">开篇</h1><p id="b">子节正文</p></body></html>');
  entries['OEBPS/toc.ncx'] = strToU8('<ncx><navMap><navPoint id="one"><navLabel><text>开篇目录</text></navLabel><content src="one.xhtml#a"/><navPoint id="two"><navLabel><text>子节</text></navLabel><content src="one.xhtml#b"/></navPoint></navPoint></navMap></ncx>');
  const book = await readEpub(Buffer.from(zipSync(entries)));
  expect(book.toc[0].title).toBe('开篇目录'); expect(book.toc[0].children[0].title).toBe('子节'); expect(book.toc[0].children[0].anchor).toEqual(book.destinations['OEBPS/one.xhtml#b']);
  expect((await readEpub(Buffer.from(zipSync(epubEntries())))).toc).toEqual([]);
});
it('EPUB 结构化图文、层级目录与脚注目标；恶意与缺失资源安全降级', async () => {
  const entries = epubEntries() as Record<string, Uint8Array>;
  const opf = new TextDecoder().decode(entries['OEBPS/book.opf']).replace('<manifest>', '<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'); entries['OEBPS/book.opf'] = strToU8(opf);
  entries['OEBPS/nav.xhtml'] = strToU8('<html><body><nav epub:type="toc"><ol><li><a href="one.xhtml#start">开篇</a><ol><li><a href="one.xhtml#note">脚注</a></li></ol></li><li><a href="two.xhtml">第二章</a></li></ol></nav></body></html>');
  entries['OEBPS/one.xhtml'] = strToU8('<html><body><h1 id="start">开篇</h1><p>正文<a href="#note" onclick="evil()">注一</a></p><img src="https://bad.test/image.png" alt="外部图"/><ul><li>列表甲</li><li>列表乙</li></ul><table><tr><th>列甲</th><th>列乙</th></tr><tr><td>一</td><td>二</td></tr></table><p id="note">脚注正文</p><script>evil()</script></body></html>');
  const book = await readEpub(Buffer.from(zipSync(entries)));
  expect(book.toc[0].title).toBe('开篇'); expect(book.toc[0].children[0].anchor).toEqual(book.destinations['OEBPS/one.xhtml#note']);
  expect(book.blocks.find((block) => block.links?.length)?.links?.[0].target).toBe('OEBPS/one.xhtml#note');
  expect(book.blocks.find((block) => block.kind === 'table')?.cells).toEqual([['列甲', '列乙'], ['一', '二']]);
  expect(book.blocks.some((block) => block.kind === 'list')).toBe(true); expect(book.blocks.find((block) => block.image)?.image?.src).toBeUndefined();
  expect(book.notices.join()).toContain('缺失'); expect(book.text).not.toContain('evil');
});
