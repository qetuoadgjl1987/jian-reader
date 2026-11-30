import { test, expect, type ElectronApplication } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { launch, temporary, select, close, state, visibleOffset } from './helpers';
import { makeDocx, makeOdt, makeMarkdown, makeRtf, png } from '../fixtures/formats';
import { makeEpub, makePdf } from '../fixtures/books';

let directory: string, app: ElectronApplication | undefined;
test.beforeEach(async () => { directory = await temporary(); });
test.afterEach(async () => { if (app) await app.close().catch(() => {}); app = undefined; await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
for (const format of ['docx', 'markdown', 'odt', 'rtf', 'htm']) test(`${format} 真实线程：中文结构、全文搜索、书签与重启恢复`, async () => {
  const filename = path.join(directory, `阅读.${format}`), data = path.join(directory, 'data');
  const input = format === 'docx' ? makeDocx() : format === 'odt' ? makeOdt() : format === 'rtf' ? makeRtf() : format === 'markdown' ? makeMarkdown() : `<header>忽略导航</header><main><h1>HTML 中文文章</h1><p>开篇正文</p><img src="picture.png" alt="本地插图">${Array.from({ length: 600 }, (_, i) => `<p>文档第${String(i).padStart(4, '0')}段 中文内容</p>`).join('')}</main>`;
  await fs.writeFile(filename, input); await fs.writeFile(path.join(directory, 'picture.png'), png);
  let running = await launch(data); app = running.app; let { page } = running;
  await select(app, page, filename); await expect(page.locator('.text-block').first()).toContainText(/中文|文档|RTF/);
  if (['docx', 'odt', 'markdown', 'htm'].includes(format)) {
    const image = page.locator('.text-block img').first(); await expect(image).toBeVisible(); expect(await image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
    await page.getByRole('tab', { name: '目录', exact: true }).click(); await expect(page.locator('.toc-list').first()).not.toBeEmpty();
  }
  await page.keyboard.press('Control+f'); await page.getByLabel('书内搜索关键词').fill('文档第0599段');
  await expect(page.getByLabel('搜索结果数量')).toHaveText('1 / 1'); await expect(page.locator('mark.search-hit')).toBeInViewport();
  await page.getByRole('button', { name: '关闭搜索' }).click(); await page.getByRole('button', { name: '添加书签', exact: true }).click(); await expect(page.locator('.toast')).toContainText('已收藏');
  await page.getByRole('button', { name: '放大字号' }).click();
  await close(app); app = undefined; const stored = await state(data), record = Object.values(stored.files)[0] as { anchor: { offset: number } }; expect(record.anchor.offset).toBeGreaterThan(1000);
  running = await launch(data); app = running.app; page = running.page;
  await expect.poll(() => visibleOffset(page, record.anchor.offset)).toBe(true); await page.getByRole('tab', { name: /^书签/ }).click(); await expect(page.locator('.bookmark-jump')).toHaveCount(1);
});
test('真实二进制 DOC 中文、表格，九种格式切换及坏文档失败后仍可阅读', async () => {
  const running = await launch(directory); app = running.app; const { page } = running;
  await select(app, page, path.resolve('tests/fixtures/doc/chinese.doc')); await expect(page.locator('.reader-page')).toContainText('这是一个用来测试');
  await select(app, page, path.resolve('tests/fixtures/doc/table.doc')); await expect(page.locator('.reader-page')).toContainText('License');
  for (const [name, content] of [['小说.txt', '中文小说'], ['书.epub', makeEpub()], ['书.pdf', makePdf()], ['文档.docx', makeDocx(3)], ['说明.md', makeMarkdown(3)], ['文档.odt', makeOdt(3)], ['文档.rtf', makeRtf(3)], ['文章.html', '<article><h1>中文文章</h1><p>正文</article>']] as const) {
    const filename = path.join(directory, name); await fs.writeFile(filename, content); await select(app, page, filename); await expect(page.locator('.current-file')).toHaveText(name);
  }
  const bad = path.join(directory, '损坏.docx'); await fs.writeFile(bad, 'not a document'); await select(app, page, bad); await expect(page.getByRole('alert').last()).toContainText(/DOCX|归档/);
  await select(app, page, path.join(directory, '小说.txt')); await expect(page.locator('.reader-page')).toContainText('中文小说');
});
test('HTML 和 Markdown 不执行脚本，不读取外部图片或越界图片；超限反馈', async () => {
  const running = await launch(directory); app = running.app; const { page } = running; const requests: string[] = [];
  page.on('request', (request) => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  const html = path.join(directory, '恶意.html'); await fs.writeFile(html, '<main><h1>安全正文</h1><script>window.pwned=true;fetch("https://example.com")</script><img src="https://example.com/a.png" alt="外部图片"><img src="../outside.png" alt="越界图片"><iframe src="https://example.com"></iframe></main>');
  await select(app, page, html); expect(await page.evaluate(() => (window as unknown as { pwned?: boolean }).pwned)).toBeUndefined(); expect(requests).toEqual([]); await expect(page.getByRole('alert').last()).toContainText('替代文字');
  const md = path.join(directory, '原始.md'); await fs.writeFile(md, '# 正文\n<script>window.pwned=true</script>\n![外部](https://example.com/image.png)'); await select(app, page, md); expect(await page.evaluate(() => (window as unknown as { pwned?: boolean }).pwned)).toBeUndefined(); expect(requests).toEqual([]);
  const huge = path.join(directory, '超限.rtf'), handle = await fs.open(huge, 'w'); await handle.truncate(33 * 1024 ** 2); await handle.close(); await select(app, page, huge); await expect(page.getByRole('alert').last()).toContainText('32 MiB');
});
