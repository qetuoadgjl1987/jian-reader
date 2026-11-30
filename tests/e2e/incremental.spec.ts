import { test, expect, type ElectronApplication } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { launch, temporary, select, close, state, scroll, topOffset, visibleOffset, novel } from './helpers';
import { makeRichEpub, makeEpub, makePdf } from '../fixtures/books';
import { fileId } from '../../src/main/identity';
import { readEpub } from '../../src/core/epub';
import { mapLegacyAnchors } from '../../src/core/navigation';

let directory: string, app: ElectronApplication | undefined;
test.beforeEach(async () => { directory = await temporary(); });
test.afterEach(async () => { if (app) await app.close().catch(() => {}); app = undefined; await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

test('TXT 目录、关闭识别、主题排版跨启动保留；导航返回与系统主题', async () => {
  const filename = path.join(directory, '章节.txt'); await fs.writeFile(filename, `第一章 山风\n${novel(2000)}\n第二章 归途\n${novel(1000)}`);
  let running = await launch(directory); app = running.app; let { page } = running; await select(app, page, filename);
  await scroll(page, 8000); const origin = await topOffset(page);
  await page.getByRole('tab', { name: '目录', exact: true }).click(); await page.getByRole('button', { name: '第二章 归途', exact: true }).click();
  await expect.poll(() => topOffset(page)).toBeGreaterThan(50000);
  await page.getByRole('button', { name: '返回上一阅读位置' }).click(); await expect.poll(() => visibleOffset(page, origin)).toBe(true);
  await page.getByRole('button', { name: '排版与主题', exact: true }).click(); await page.getByLabel('主题', { exact: true }).selectOption('dark'); await page.getByLabel('正文字体').selectOption('sans'); await page.getByLabel('正文行距').selectOption('2.3'); await page.getByLabel('阅读宽度', { exact: true }).selectOption('600');
  await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', 'dark'); await expect.poll(() => visibleOffset(page, origin)).toBe(true);
  await page.getByLabel('识别 TXT 章节目录').uncheck(); await expect(page.getByRole('tabpanel', { name: '章节目录' })).toContainText('已关闭');
  await page.getByLabel('主题', { exact: true }).selectOption('system'); await page.emulateMedia({ colorScheme: 'light' }); await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', 'light'); await page.emulateMedia({ colorScheme: 'dark' }); await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: '关闭阅读设置' }).click(); await page.screenshot({ path: 'test-results/incremental-dark.png' });
  await close(app); app = undefined; running = await launch(directory); app = running.app; page = running.page;
  expect((await state(directory)).preferences).toMatchObject({ theme: 'system', fontFamily: 'sans', lineHeight: 2.3, readingWidth: 600, txtChapters: false });
  await expect.poll(() => visibleOffset(page, origin)).toBe(true);
});

test('EPUB 插图、列表、表格、层级目录、脚注与全文搜索未挂载区域', async () => {
  const filename = path.join(directory, '图文.epub'); await fs.writeFile(filename, makeRichEpub());
  const running = await launch(directory); app = running.app; const { page } = running; await select(app, page, filename);
  await expect(page.getByRole('img', { name: '山间插图' })).toBeVisible(); expect(await page.getByRole('img', { name: '山间插图' }).evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByRole('table')).toContainText('山间来信'); await expect(page.locator('.text-block.list')).toHaveCount(2);
  await page.screenshot({ path: 'test-results/incremental-rich-layout.png' });
  await page.getByRole('link', { name: '脚注一', exact: true }).click(); await expect(page.getByRole('button', { name: '返回上一阅读位置' })).toBeEnabled(); await page.getByRole('button', { name: '返回上一阅读位置' }).click();
  await page.getByRole('tab', { name: '目录', exact: true }).click(); await expect(page.locator('.toc-list .toc-list')).toContainText('脚注目录'); await page.getByRole('button', { name: '晚风目录', exact: true }).click();
  await expect.poll(() => topOffset(page)).toBeGreaterThan(20);
  await page.getByRole('button', { name: '返回上一阅读位置' }).click();
  await page.keyboard.press('Control+f'); await page.getByLabel('书内搜索关键词').fill('乙第01499段');
  await expect(page.getByLabel('搜索结果数量')).toHaveText('1 / 1'); await expect(page.locator('mark.search-hit')).toContainText('乙第01499段'); await expect(page.locator('mark.search-hit')).toBeInViewport();
  await page.getByLabel('书内搜索关键词').fill('不存在的文字'); await expect(page.getByLabel('搜索结果数量')).toHaveText('无结果');
  await page.getByLabel('书内搜索关键词').fill('乙第'); await expect(page.getByLabel('搜索结果数量')).toHaveText('1 / 1500'); await page.getByRole('button', { name: '下一个搜索结果' }).click(); await expect(page.getByLabel('搜索结果数量')).toHaveText('2 / 1500');
  await page.getByRole('button', { name: '关闭搜索' }).click(); await expect(page.locator('mark')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/incremental-epub.png' });
  await page.keyboard.press('Control+f'); await page.getByLabel('书内搜索关键词').fill('乙');
  const txt = path.join(directory, '切换.txt'); await fs.writeFile(txt, '当前书的内容'); await select(app, page, txt); await expect(page.getByLabel('书内搜索关键词')).toHaveValue(''); await expect(page.locator('mark')).toHaveCount(0); await expect(page.getByRole('button', { name: '返回上一阅读位置' })).toBeDisabled();
});

test('PDF 大纲、跳页、适应宽度与整页，跨页全文搜索和返回', async () => {
  const filename = path.join(directory, '大纲.pdf'); await fs.writeFile(filename, makePdf());
  let running = await launch(directory); app = running.app; let { page } = running; await select(app, page, filename);
  await page.getByRole('tab', { name: '目录', exact: true }).click(); await page.getByRole('button', { name: 'Final page', exact: true }).click(); await expect(page.getByLabel('阅读进度')).toContainText('第 3 / 3 页');
  await page.getByRole('button', { name: '返回上一阅读位置' }).click(); await expect(page.getByLabel('阅读进度')).toContainText('第 1 / 3 页');
  await page.getByLabel('PDF 适应模式').selectOption('page');
  await expect.poll(() => page.locator('[data-pdf-page="0"]').evaluate((element) => element.getBoundingClientRect().height <= element.closest('.reader-viewport')!.clientHeight - 50)).toBe(true);
  await page.getByLabel('PDF 适应模式').selectOption('width'); await page.getByLabel('跳转页码').fill('2'); await page.getByRole('button', { name: '跳页', exact: true }).click(); await expect(page.getByLabel('阅读进度')).toContainText('第 2 / 3 页');
  await page.keyboard.press('Control+f'); await page.getByLabel('书内搜索关键词').fill('Reading page 3'); await expect(page.getByLabel('搜索结果数量')).toHaveText('1 / 1'); await expect(page.locator('[data-pdf-page="2"] .pdf-search-hit')).toBeInViewport();
  await page.getByLabel('书内搜索关键词').fill('Reading page'); await expect(page.getByLabel('搜索结果数量')).toHaveText('1 / 3'); await page.getByRole('button', { name: '下一个搜索结果' }).click(); await expect(page.getByLabel('搜索结果数量')).toHaveText('2 / 3');
  await page.getByRole('button', { name: '关闭搜索' }).click(); await page.getByLabel('PDF 适应模式').selectOption('page');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(700, 640)); await page.waitForTimeout(250); await page.getByRole('button', { name: '隐藏阅读菜单' }).click();
  await close(app); app = undefined; running = await launch(directory); app = running.app; page = running.page; await expect(page.getByLabel('PDF 适应模式')).toHaveValue('page');
  await page.getByRole('button', { name: '放大页面' }).click(); await expect(page.getByLabel('PDF 适应模式')).toHaveValue('manual');
});

test('书库按名查找、取消移除与确认移除；保留原文件且不再自动恢复', async () => {
  const first = path.join(directory, '山风.txt'), second = path.join(directory, '星光.txt'); await fs.writeFile(first, novel()); await fs.writeFile(second, '星光正文');
  let running = await launch(directory); app = running.app; let { page } = running; await select(app, page, first); await select(app, page, second);
  await page.getByLabel('查找书库').fill('不存在'); await expect(page.getByRole('tabpanel', { name: '我的书库', exact: true })).toContainText('没有匹配');
  await page.getByLabel('查找书库').fill('星光'); await expect(page.locator('.library-item')).toHaveCount(1);
  await page.getByRole('button', { name: '移除 星光.txt', exact: true }).click(); await page.getByRole('button', { name: '取消', exact: true }).click(); await expect(page.locator('.library-item')).toHaveCount(1);
  await page.getByRole('button', { name: '移除 星光.txt', exact: true }).click(); await page.getByRole('button', { name: '确认移除', exact: true }).click(); await expect(page.locator('.library-item')).toHaveCount(0); expect(await fs.readFile(second, 'utf8')).toBe('星光正文');
  await close(app); app = undefined; running = await launch(directory); app = running.app; page = running.page; await expect(page.getByRole('heading')).toHaveText('好故事，从这里翻开'); expect((await state(directory)).recent).toBeNull(); expect(Object.keys((await state(directory)).files)).toHaveLength(1);
});

test('修改时间不丢记录，正文变化保留书签；取消重置与备份失败均安全', async () => {
  const filename = path.join(directory, '保护.txt'); await fs.writeFile(filename, novel()); const running = await launch(directory); app = running.app; const { page } = running; await select(app, page, filename); await scroll(page, 12000);
  await page.getByRole('button', { name: '添加书签', exact: true }).click(); await expect(page.locator('.toast')).toContainText('已收藏'); const before = await state(directory), id = before.recent.id;
  await fs.utimes(filename, new Date(), new Date(Date.now() + 2000)); await select(app, page, filename); await expect(page.locator('.recovery-notice')).toHaveCount(0); expect((await state(directory)).files[id].bookmarks).toHaveLength(1);
  await fs.appendFile(filename, '\n新增结尾'); await select(app, page, filename); await expect(page.locator('.recovery-notice')).toBeVisible(); expect((await state(directory)).files[id].bookmarks).toHaveLength(1);
  await page.getByRole('button', { name: '重置进度与书签', exact: true }).click(); await page.getByRole('button', { name: '取消', exact: true }).click(); expect((await state(directory)).files[id].bookmarks).toHaveLength(1);
  await app.evaluate(() => { const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs'); const write = fs.promises.writeFile; (globalThis as any).originalWrite = write; fs.promises.writeFile = async (...args: any[]) => { if (String(args[0]).includes('.recovery-')) throw new Error('backup denied'); return (write as any)(...args); }; });
  await page.getByRole('button', { name: '重置进度与书签', exact: true }).click(); await page.getByRole('button', { name: '确认重置', exact: true }).click(); await expect(page.getByRole('alert').filter({ hasText: '旧记录已保留' })).toBeVisible(); expect((await state(directory)).files[id].bookmarks).toHaveLength(1);
  await app.evaluate(() => { const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs'); fs.promises.writeFile = (globalThis as any).originalWrite; });
  await page.getByRole('button', { name: '取消', exact: true }).click(); await page.getByRole('button', { name: '保留进度继续阅读', exact: true }).click(); await expect(page.locator('.recovery-notice')).toHaveCount(0);
});

test('移动文件通过核对内容重新关联；误选、取消及目标已在书库时保护旧记录', async () => {
  const original = path.join(directory, '原书.txt'), moved = path.join(directory, '改名.txt'), other = path.join(directory, '另一本.txt'); await fs.writeFile(original, novel()); await fs.writeFile(other, '另一份内容');
  const running = await launch(directory); app = running.app; const { page } = running; await select(app, page, original); await scroll(page, 18000); await page.getByRole('button', { name: '添加书签', exact: true }).click(); await expect(page.locator('.toast')).toContainText('已收藏'); const before = await state(directory), id = before.recent.id, offset = before.files[id].bookmarks[0].anchor.offset;
  await fs.rename(original, moved);
  await app.evaluate(({ dialog }) => { dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] }); }); await page.getByRole('button', { name: '定位文件 原书.txt', exact: true }).click(); expect((await state(directory)).files[id].path).toBe(original);
  await app.evaluate(({ dialog }, value) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [value] }); }, other); await page.getByRole('button', { name: '定位文件 原书.txt', exact: true }).click(); await expect(page.getByRole('alert')).toContainText('无法确认是同一本书'); expect((await state(directory)).files[id].path).toBe(original);
  await page.getByRole('button', { name: '保留旧记录', exact: true }).click();
  await app.evaluate(() => { const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs'); (globalThis as any).originalRename = fs.promises.rename; fs.promises.rename = async () => { throw new Error('relocate flush denied'); }; });
  try {
    await app.evaluate(({ dialog }, value) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [value] }); }, moved); await page.getByRole('button', { name: '定位文件 原书.txt', exact: true }).click(); await expect(page.getByRole('alert').filter({ hasText: 'relocate flush denied' })).toBeVisible(); expect((await state(directory)).files[id].path).toBe(original);
  } finally { await app.evaluate(() => { const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs'); fs.promises.rename = (globalThis as any).originalRename; }); }
  if (await page.getByRole('button', { name: '关闭保存提示' }).count()) await page.getByRole('button', { name: '关闭保存提示' }).click();
  await app.evaluate(({ dialog }, value) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [value] }); }, moved); await page.getByRole('button', { name: '定位文件 原书.txt', exact: true }).click(); await expect(page.locator('.current-file')).toHaveText('改名.txt'); await expect.poll(() => visibleOffset(page, offset)).toBe(true);
  const after = await state(directory); expect(after.recent.id).toBe(id); expect(Object.keys(after.files)).toHaveLength(1); expect(after.files[id].bookmarks).toHaveLength(1); expect(after.files[id].path).toBe(moved);
  await select(app, page, other); await app.evaluate(({ dialog }, value) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [value] }); }, other); await page.getByRole('button', { name: '定位文件 改名.txt', exact: true }).click(); await expect(page.getByRole('alert')).toContainText('已在书库'); expect((await state(directory)).files[id].path).toBe(moved);
  await fs.writeFile(original, '原路径出现了另一本书'); await select(app, page, original); const reused = await state(directory); expect(reused.recent.id).not.toBe(id); expect(reused.files[id].path).toBe(moved); expect(reused.files[id].bookmarks).toHaveLength(1);
  const candidate = path.join(directory, '候选.txt'); await fs.writeFile(candidate, '不同的新书'); await app.evaluate(({ dialog }, value) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [value] }); }, candidate); await page.getByRole('button', { name: '定位文件 改名.txt', exact: true }).click(); await page.getByRole('button', { name: '作为新书导入', exact: true }).click(); await expect(page.locator('.current-file')).toHaveText('候选.txt'); expect((await state(directory)).files[id].bookmarks).toHaveLength(1);
});

test('EPUB 旧内容模型迁移保留旧副本，并恢复原正文附近与书签', async () => {
  const filename = path.join(directory, '旧EPUB.epub'), bytes = makeEpub(); await fs.writeFile(filename, bytes);
  const parsed = await readEpub(bytes), id = fileId(filename), stat = await fs.stat(filename), original = { offset: 65000, top: -2 }, mapped = mapLegacyAnchors(parsed.legacyText, parsed.text, [original])![0];
  const oldRecord = { id, path: filename, size: stat.size, mtimeMs: stat.mtimeMs, format: 'epub', length: parsed.legacyText.length, readAt: 1, anchor: original, bookmarks: [{ id: 'old-bookmark', label: '原书签', anchor: original, createdAt: 1 }] };
  await fs.writeFile(path.join(directory, 'state.json'), JSON.stringify({ schemaVersion: 2, fontSize: 22, recent: { id, path: filename }, files: { [id]: oldRecord }, preferences: { sidebarVisible: true, pdfScale: 1 }, timer: { elapsedMs: 1234, alarmAt: null } }));
  let running = await launch(directory); app = running.app; let { page } = running; await expect(page.locator('.recovery-notice')).toBeVisible(); await expect.poll(() => visibleOffset(page, mapped.offset)).toBe(true);
  await page.getByRole('tab', { name: /^书签/ }).click(); await expect(page.locator('.bookmark-jump')).toHaveCount(1); await page.locator('.bookmark-jump').click(); await expect.poll(() => visibleOffset(page, mapped.offset)).toBe(true);
  await page.getByRole('button', { name: '保留进度继续阅读', exact: true }).click(); await close(app); app = undefined;
  const saved = await state(directory); expect(saved.schemaVersion).toBe(3); expect(saved.files[id].contentVersion).toBe(2); expect(saved.files[id].bookmarks).toHaveLength(1); expect((await fs.readdir(directory)).some((name) => name.startsWith('state.json.v2-backup-'))).toBe(true);
  running = await launch(directory); app = running.app; page = running.page; await expect.poll(() => visibleOffset(page, mapped.offset)).toBe(true); await expect(page.locator('.recovery-notice')).toHaveCount(0);
});
