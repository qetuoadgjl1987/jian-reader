import { describe, it, expect } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import iconv from 'iconv-lite';
import { StateStore, defaults } from '../../src/main/store';
import { exportBackup, parseBackup, previewBackup, mergeBackup } from '../../src/main/backup';
import { ImportQueue } from '../../src/main/batch';
import { FileService } from '../../src/main/files';
import { fileId } from '../../src/main/identity';
import { decodeText } from '../../src/core/text';
import { readOfficeFormat } from '../../src/core/formats';
import type { FileRecord, OpenResult, ReaderState } from '../../src/shared/types';

const book = (name = 'book.txt', hash = 'a'.repeat(64)): FileRecord => {
  const filename = path.resolve(name), id = fileId(filename);
  return { id, path: filename, format: 'txt', size: 100, mtimeMs: 1, length: 1000, anchor: { offset: 50, top: 10 }, readAt: 1, fingerprint: hash, contentVersion: 1, bookmarks: [{ id: 'mark-1', label: '位置', anchor: { offset: 60, top: 0 }, createdAt: 1 }] };
};
const withBook = (item = book()) => ({ ...defaults(), files: { [item.id]: item } });
const opened = (name: string): OpenResult => ({ status: 'opened', document: { id: fileId(name), name, encoding: 'UTF-8', blocks: [], length: 1, anchor: { offset: 0, top: 0 }, changed: false, empty: false, format: 'txt' }, library: [] });

describe('batch queue', () => {
  it('bounds work, skips duplicate paths, records mixed errors, and activates only first success', async () => {
    const calls: boolean[] = [], reports: unknown[] = [];
    const queue = new ImportQueue(async (name, active) => { calls.push(active); return name.endsWith('bad') ? { status: 'error', message: '损坏' } : opened(name); }, () => {}, (report) => reports.push(report));
    const result = await queue.run(['bad', 'a', 'a', 'b'].map((name) => path.resolve(name)));
    expect(result.status).toBe('opened'); expect(calls).toEqual([true, true, false]);
    expect(reports.at(-1)).toMatchObject({ total: 4, running: false, items: [{ status: 'error' }, { status: 'success' }, { status: 'duplicate' }, { status: 'success' }] });
    expect((await queue.run(Array(101).fill(path.resolve('a')))).status).toBe('error');
    expect(await queue.run([path.resolve('bad')])).toEqual({ status: 'error', message: '损坏' });
  });
  it('cancel preserves successes and supersession makes old response stale', async () => {
    let queue: ImportQueue; const reports: { running: boolean }[] = [];
    queue = new ImportQueue(async (name) => { queue.stop(); return opened(name); }, () => {}, (value) => reports.push(value));
    expect((await queue.run([path.resolve('a'), path.resolve('b')])).status).toBe('opened');
    queue = new ImportQueue(async (name) => { queue.stop(true); return opened(name); }, () => {}, (value) => reports.push(value));
    expect((await queue.run([path.resolve('a')])).status).toBe('stale');
    expect(reports.at(-1)?.running).toBe(false);
  });
  it('delivers the first readable document while the second parse is still pending', async () => {
    let finish!: (result: OpenResult) => void, first: OpenResult | undefined;
    const pending = new Promise<OpenResult>((resolve) => { finish = resolve; });
    const queue = new ImportQueue(async (name) => name.endsWith('one') ? opened(name) : pending, () => {}, () => {});
    let complete = false;
    const job = queue.run([path.resolve('one'), path.resolve('two')], async (result) => { first = result; }).then(() => { complete = true; });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(first?.status).toBe('opened'); expect(complete).toBe(false);
    finish(opened(path.resolve('two'))); await job; expect(complete).toBe(true);
  });
});

describe('versioned data backup', () => {
  it('exports metadata only, removes schedules and recent paths, validates limits/version/identity', () => {
    const state = withBook(); state.timer = { elapsedMs: 42, alarmAt: Date.now() + 100000 }; state.recent = { id: book().id, path: book().path };
    const encoded = exportBackup(state), incoming = parseBackup(encoded);
    expect(incoming.timer).toEqual({ elapsedMs: 0, alarmAt: null }); expect(incoming.recent).toBeNull();
    expect(incoming.files[book().id].needsVerification).toBe(true);
    expect(() => parseBackup(encoded.replace('"version": 1', '"version": 99'))).toThrow(/版本/);
    expect(() => parseBackup('x'.repeat(16 * 1024 ** 2 + 1))).toThrow(/限额/);
    expect(() => previewBackup(withBook(), withBook(book('book.txt', 'b'.repeat(64))))).toThrow(/身份冲突/);
    expect(() => previewBackup(defaults(), withBook({ ...book(), fingerprint: undefined }))).toThrow(/指纹/);
  });
  it('preview is read-only; confirmed merge preserves local identities, deduplicates marks and keeps timer', async () => {
    const store = new StateStore(await fs.mkdtemp(path.join(os.tmpdir(), 'jian-backup-'))); store.state = withBook();
    store.state.timer = { elapsedMs: 500, alarmAt: 123456 }; const original = structuredClone(store.state);
    const renamed = book('elsewhere.txt'); renamed.anchor.offset = 200; renamed.bookmarks.push({ ...renamed.bookmarks[0], id: 'mark-2', anchor: { offset: 300, top: 0 } });
    const incoming = parseBackup(exportBackup(withBook(renamed)));
    const preview = previewBackup(store.state, incoming); expect(preview).toMatchObject({ added: 0, books: 1, conflicts: [{ id: renamed.id }] }); expect(store.state).toEqual(original);
    const liveTimer = store.state.timer;
    await mergeBackup(store, incoming, { [renamed.id]: 'incoming' }, true);
    expect(store.state.files[book().id].anchor.offset).toBe(200); expect(store.state.files[book().id].bookmarks).toHaveLength(2);
    expect(store.state.files[book().id].path).toBe(book().path); expect(store.state.timer).toEqual(original.timer);
    expect(store.state.timer).toBe(liveTimer); liveTimer.elapsedMs = 700;
    await mergeBackup(store, incoming, { [renamed.id]: 'incoming' }, false);
    expect(Object.keys(store.state.files)).toHaveLength(1); expect(store.state.files[book().id].bookmarks).toHaveLength(2);
    expect((await fs.readdir(store.directory)).some((name) => name.includes('.recovery-'))).toBe(true);
  });
  it('new records require native relocation and do not read candidate paths', async () => {
    const store = new StateStore(await fs.mkdtemp(path.join(os.tmpdir(), 'jian-backup-')));
    await mergeBackup(store, parseBackup(exportBackup(withBook())), {}, false);
    const result = await new FileService(store).open(book().path);
    expect(result).toMatchObject({ status: 'error', message: expect.stringContaining('定位文件') }); expect(store.state.recent).toBeNull();
  });
  it('requires conflict choices and rolls back on write or backup failure', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'jian-backup-'));
    const store = new StateStore(directory, { ...fs, rename: async () => { throw new Error('write denied'); } }); store.state = withBook();
    const original = structuredClone(store.state), incoming = parseBackup(exportBackup(withBook()));
    await expect(mergeBackup(store, incoming, {}, true)).rejects.toThrow(/冲突/);
    await expect(mergeBackup(store, incoming, { [book().id]: 'incoming' }, true)).rejects.toThrow(/write denied/); expect(store.state).toEqual(original);
    const failed = new StateStore(directory, { ...fs, writeFile: async () => { throw new Error('backup denied'); } }); failed.state = withBook();
    await expect(mergeBackup(failed, incoming, { [book().id]: 'incoming' }, false)).rejects.toThrow(/backup denied/); expect(failed.state).toEqual(original);
  });
});

describe('explicit TXT encodings and HTML', () => {
  it('strictly validates requested encodings and preserves auto detection', () => {
    const text = '中文段落\n第二段';
    for (const encoding of ['utf8', 'gbk', 'gb18030'] as const) expect(decodeText(iconv.encode(text, encoding), encoding).text).toBe(text);
    expect(decodeText(iconv.encode(text, 'gbk')).text).toBe(text);
    expect(() => decodeText(iconv.encode(text, 'gbk'), 'utf8')).toThrow(/解码/);
    expect(() => decodeText(iconv.encode('𠀀', 'gb18030'), 'gbk')).toThrow(/解码/);
  });
  it('prefers main/article, safely extracts incomplete HTML and GBK, rejects blank/script-only content', async () => {
    const input = '<header>导航</header><main><h1 id="one">中文文章</h1><p onclick="bad()">内容<script>bad()</script></p><table><tr><td>表格</td></tr></table><img src="local.png" alt="插图"><a href="#one">返回</a></main><footer>页脚</footer>';
    const loaded: string[] = [];
    const rich = await readOfficeFormat('html', iconv.encode(input, 'gbk'), async (href) => { loaded.push(href); return 'data:image/png;base64,ok'; });
    expect(rich.text).toContain('中文文章'); expect(rich.text).not.toMatch(/导航|页脚|bad/); expect(rich.toc[0].title).toBe('中文文章'); expect(loaded).toEqual(['local.png']);
    expect((await readOfficeFormat('html', Buffer.from('<p>无主节点的文章'), async () => '')).text).toContain('无主节点');
    await expect(readOfficeFormat('html', Buffer.from('<script>only()</script>'), async () => '')).rejects.toThrow(/正文/);
    await expect(readOfficeFormat('html', Buffer.from([0xff]), async () => '')).rejects.toThrow(/解码/);
  });
});
