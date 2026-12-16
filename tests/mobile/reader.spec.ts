import { test, expect, type Page } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import iconv from 'iconv-lite';
import { makeDocx, makeOdt, makeMarkdown, makeRtf } from '../fixtures/formats';
import { makeEpub, makePdf } from '../fixtures/books';
import { novel, scroll, topOffset, visibleOffset } from '../e2e/helpers';

let directory: string;
test.beforeEach(async ({ page }) => { directory = await fs.mkdtemp(path.join(os.tmpdir(), 'jian-mobile-')); await page.goto('/'); await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false'); });
test.afterEach(async () => { await fs.rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }); });
async function open(page: Page, filename: string | string[]) {
  const picker = page.waitForEvent('filechooser'); await page.getByRole('button', { name: '打开文件', exact: true }).click(); await (await picker).setFiles(filename);
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
}
async function tools(page: Page) { const toggle = page.getByRole('button', { name: '更多阅读工具' }); if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click(); }
async function assertNoOverflow(page: Page) { expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); }
async function pinch(page: Page, x: number, y: number, from: number, to: number, cancel = false) {
  const client = await page.context().newCDPSession(page);
  const points = (radius: number) => [{ x: x - radius, y, id: 1 }, { x: x + radius, y, id: 2 }];
  try {
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(from) });
    for (let i = 1; i <= 6; i++) {
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(from + (to - from) * i / 6) });
    }
    await client.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
  } finally { await client.detach(); }
}
async function layout(page: Page) {
  return page.evaluate(() => ({
    scale: window.visualViewport!.scale,
    bounds: [...document.querySelectorAll('.toolbar,.pinch-lock,.sidebar,.reader-viewport')].map(node => node.getBoundingClientRect().toJSON())
  }));
}

test('双指只缩放 PDF，保持指尖位置和界面大小，放大后可以单指平移', async ({ page }) => {
  const file = path.join(directory, '缩放.pdf');
  await fs.writeFile(file, makePdf());
  await open(page, file);
  const sheet = page.locator('[data-pdf-page="0"]');
  await expect(sheet.locator('.textLayer')).toContainText('你好');
  const before = await layout(page);
  expect(before.scale).toBe(1);
  const original = (await sheet.boundingBox())!;
  const x = original.x + original.width * 0.65, y = original.y + original.height * 0.33;
  await pinch(page, x, y, 48, 84);
  await expect.poll(async () => (await sheet.boundingBox())!.width / original.width).toBeCloseTo(1.75, 2);
  await expect.poll(async () => {
    const rect = (await sheet.boundingBox())!;
    return Math.hypot(rect.x + rect.width * 0.65 - x, rect.y + rect.height * 0.33 - y);
  }).toBeLessThan(3);
  expect(await layout(page)).toEqual(before);
  const left = () => page.locator('.pdf-viewport').evaluate(node => node.scrollLeft);
  const start = await left();
  const client = await page.context().newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 8; i++) await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 10 * i, y }] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await client.detach();
  await expect.poll(left).toBeGreaterThan(start + 15);
  await pinch(page, x, y, 84, 48);
  await expect.poll(async () => (await sheet.boundingBox())!.width).toBeCloseTo(original.width, 0);
  expect(await layout(page)).toEqual(before);
  await assertNoOverflow(page);
});

test('锁定只禁用双指缩放，加减按钮仍可用，换书和重启后可解锁', async ({ page }) => {
  const file = path.join(directory, '锁定.pdf'), text = path.join(directory, '锁定.txt');
  await fs.writeFile(file, makePdf());
  await fs.writeFile(text, novel());
  await open(page, file);
  const sheet = page.locator('[data-pdf-page="0"]');
  await expect(sheet.locator('.textLayer')).toContainText('你好');
  const rect = (await sheet.boundingBox())!;
  const x = rect.x + rect.width / 2, y = rect.y + 180;
  const lock = page.getByRole('button', { name: '锁定双指缩放' });
  const unlock = page.getByRole('button', { name: '解锁双指缩放' });
  await expect(lock).toHaveAttribute('aria-pressed', 'false');
  await lock.tap();
  await expect(unlock).toHaveAttribute('aria-pressed', 'true');
  const before = await layout(page);
  await pinch(page, x, y, 50, 80);
  await expect(page.locator('.pdf-pages')).toHaveCSS('transform', 'none');
  expect((await sheet.boundingBox())!.width).toBe(rect.width);
  expect(await layout(page)).toEqual(before);
  await tools(page);
  const adjust = (name: string) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).tap();
  await adjust('缩小页面');
  await expect.poll(async () => (await sheet.boundingBox())!.width).toBeCloseTo(rect.width * 0.9, 0);
  await adjust('放大页面');
  await expect.poll(async () => (await sheet.boundingBox())!.width).toBeCloseTo(rect.width, 0);
  const close = page.getByRole('button', { name: '收起阅读工具' });
  if (await close.isVisible()) await close.tap();
  await open(page, text);
  await expect(page.locator('.reader-page')).toHaveCSS('font-size', '20px');
  await page.reload();
  await expect(unlock).toHaveAttribute('aria-pressed', 'true');
  const article = page.locator('.reader-page');
  await expect(article).toHaveCSS('font-size', '20px');
  await pinch(page, x, y, 50, 75);
  await expect(article).toHaveCSS('font-size', '20px');
  await tools(page);
  await adjust('放大字号');
  await expect(article).toHaveCSS('font-size', '22px');
  if (await close.isVisible()) await close.tap();
  await unlock.tap();
  await expect(lock).toHaveAttribute('aria-pressed', 'false');
  await pinch(page, x, y, 50, 75);
  await expect(article).toHaveCSS('font-size', '32px');
  await assertNoOverflow(page);
});

test('双指只调整正文字号并保存，工具栏手势和取消操作不影响阅读', async ({ page }) => {
  const file = path.join(directory, '字号.txt');
  await fs.writeFile(file, novel());
  await open(page, file);
  const article = page.locator('.reader-page');
  await expect(article).toHaveCSS('font-size', '20px');
  const before = await layout(page);
  const rect = (await page.locator('.reader-viewport').boundingBox())!;
  const x = rect.x + rect.width / 2, y = rect.y + 180;
  await pinch(page, x, y, 50, 75, true);
  await expect(article).toHaveCSS('transform', 'none');
  await pinch(page, 150, 25, 50, 75);
  await expect(article).toHaveCSS('font-size', '20px');
  expect(await layout(page)).toEqual(before);
  await pinch(page, x, y, 50, 75);
  await expect(article).toHaveCSS('font-size', '30px');
  expect(await layout(page)).toEqual(before);
  await page.reload();
  await expect(article).toHaveCSS('font-size', '30px');
  await assertNoOverflow(page);
});

async function storedSidebar(page: Page) {
  return page.evaluate(() => new Promise<boolean | undefined>((resolve, reject) => {
    const request = indexedDB.open('jian-reader-local', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, transaction = db.transaction('files', 'readonly');
      const file = transaction.objectStore('files').get('/reader/state.json');
      file.onsuccess = () => resolve(file.result ? JSON.parse(file.result).preferences.sidebarVisible : undefined);
      file.onerror = () => reject(file.error); transaction.oncomplete = () => db.close();
    };
  }));
}

test('触摸布局、菜单、横竖屏、书签、排版及重新载入恢复', async ({ page }, info) => {
  await assertNoOverflow(page); const filename = path.join(directory, '移动阅读.txt'); await fs.writeFile(filename, novel());
  await open(page, filename); await expect(page.locator('.reader-page')).toContainText('故事还很长'); await scroll(page, 9000); const offset = await topOffset(page); expect(offset).toBeGreaterThan(1000);
  await page.getByRole('button', { name: '添加书签', exact: true }).click(); await expect(page.locator('.toast')).toContainText('已收藏');
  await tools(page); await page.getByRole('button', { name: '放大字号', exact: true }).filter({ visible: true }).click();
  await expect.poll(() => visibleOffset(page, offset)).toBe(true); await page.getByRole('button', { name: '排版与主题', exact: true }).click(); await page.getByLabel('主题', { exact: true }).selectOption('dark'); await page.getByRole('button', { name: '关闭阅读设置' }).click();
  const closeTools = page.getByRole('button', { name: '收起阅读工具' }); if (await closeTools.isVisible()) await closeTools.click();
  await page.setViewportSize({ width: 844, height: 390 }); await assertNoOverflow(page); await expect.poll(() => visibleOffset(page, offset)).toBe(true);
  await page.setViewportSize(info.project.use.viewport!); await expect.poll(() => visibleOffset(page, offset)).toBe(true); await page.waitForTimeout(600);
  await page.reload(); await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false'); await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', 'dark'); await expect.poll(() => visibleOffset(page, offset)).toBe(true);
  const show = page.getByRole('button', { name: '显示阅读菜单' }); if (await show.isVisible()) await show.click(); await page.getByRole('tab', { name: /^书签/ }).click(); await expect(page.locator('.bookmark-jump')).toHaveCount(1);
  await page.screenshot({ path: `test-results/mobile-${info.project.name}.png` });
});
test('空书库也保存侧栏设置，不因屏幕尺寸重新覆盖选择', async ({ page }) => {
  const show = page.getByRole('button', { name: '显示阅读菜单' });
  if (!(await show.isVisible())) {
    await page.getByRole('button', { name: '隐藏阅读菜单' }).click();
    await expect.poll(() => storedSidebar(page)).toBe(false);
  }
  await show.click();
  await expect(page.locator('.sidebar')).toBeVisible(); await expect.poll(() => storedSidebar(page)).toBe(true); await page.reload();
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.sidebar')).toBeVisible();
  await page.getByRole('button', { name: '隐藏阅读菜单' }).click(); await expect.poll(() => storedSidebar(page)).toBe(false); await page.reload();
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false'); await expect(page.locator('.sidebar')).toHaveCount(0);
});

test('九种格式在实际 Web Worker 中导入，中文、图片和 PDF 字体可用', async ({ page }) => {
  const samples = [
    ['小说.txt', '中文小说'], ['电子书.epub', makeEpub()], ['文档.docx', makeDocx(10)], ['说明.markdown', makeMarkdown(10)],
    ['文字.rtf', makeRtf(10)], ['文档.odt', makeOdt(10)], ['文章.htm', '<article><h1>手机上的文章</h1><p>中文正文</p></article>']
  ] as const;
  for (const [name, content] of samples) {
    const filename = path.join(directory, name); await fs.writeFile(filename, content); await open(page, filename);
    await expect(page.locator('.current-file')).toHaveText(name); await expect(page.locator('.reader-page')).toBeVisible();
    if (['docx', 'odt'].some((format) => name.endsWith(format))) { await expect(page.locator('.text-block img').first()).toBeVisible(); expect(await page.locator('.text-block img').first().evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0); }
  }
  await open(page, path.resolve('tests/fixtures/doc/chinese.doc')); await expect(page.locator('.reader-page')).toContainText('这是一个用来测试');
  const pdf = path.join(directory, '图文.pdf'); await fs.writeFile(pdf, makePdf()); await open(page, pdf); await expect(page.locator('.textLayer').first()).toContainText('你好'); await expect(page.locator('.status-left')).toContainText('3 页');
  await assertNoOverflow(page);
});

test('超过旧 64 MiB 上限的 PDF 可导入，删除源文件后仍能从私有副本重新打开', async ({ page }) => {
  const filename = path.join(directory, '大文件.pdf');
  const sample = makePdf();
  const xref = sample.indexOf('xref\n');
  const padding = 65 * 1024 ** 2;
  const trailer = sample.subarray(xref).toString().replace(`startxref\n${xref}`, `startxref\n${xref + padding}`);
  await fs.writeFile(filename, sample.subarray(0, xref));
  await fs.appendFile(filename, Buffer.alloc(padding, 32));
  await fs.appendFile(filename, trailer);
  await open(page, filename);
  await expect(page.locator('.textLayer').first()).toContainText('Reading page 1');
  await fs.unlink(filename);
  await page.reload();
  await expect(page.locator('.textLayer').first()).toContainText('你好');
  await expect(page.locator('.status-left')).toContainText('3 页');
});

test('全文搜索未挂载区域、专注退出和专注时的提醒弹窗', async ({ page }) => {
  const filename = path.join(directory, '搜索.docx'); await fs.writeFile(filename, makeDocx()); await open(page, filename);
  await tools(page); await page.getByRole('button', { name: '书内搜索', exact: true }).click(); await page.getByLabel('书内搜索关键词').fill('文档第0599段'); await expect(page.getByLabel('搜索结果数量')).toHaveText('1 / 1'); await expect(page.locator('mark.search-hit')).toBeInViewport(); await page.getByRole('button', { name: '关闭搜索' }).click();
  await tools(page); await page.getByRole('button', { name: '专注阅读', exact: true }).click(); await expect(page.getByRole('button', { name: /^退出专注/ })).toBeVisible(); await expect(page.locator('.sidebar')).toHaveCount(0);
  await page.evaluate(() => window.reader.timer({ action: 'setAlarm', at: Date.now() + 250 })); await expect(page.getByRole('alertdialog')).toBeVisible(); await page.getByRole('button', { name: '知道了' }).click(); await page.getByRole('button', { name: /^退出专注/ }).click(); await expect(page.locator('.app-shell')).not.toHaveClass(/focus-mode/);
});

test('多选、部分失败、独立书库和源文件副本跨重载可读', async ({ page }) => {
  const one = path.join(directory, '第一本.txt'), two = path.join(directory, '第二本.odt'), bad = path.join(directory, '损坏.docx');
  await fs.writeFile(one, '第一本中文正文'); await fs.writeFile(two, makeOdt(5)); await fs.writeFile(bad, 'broken'); await open(page, [one, bad, two]);
  await expect(page.locator('.import-report summary')).toContainText('已结束'); await expect(page.locator('.current-file')).toHaveText('第一本.txt'); await expect(page.locator('.import-report summary')).toContainText('成功 2'); await expect(page.locator('.import-report summary')).toContainText('失败 1');
  await fs.unlink(one); await page.reload(); await expect(page.locator('.reader-page')).toContainText('第一本中文正文');
});

test('TXT 错误编码预览、取消、应用与重载保留书签', async ({ page }) => {
  const filename = path.join(directory, '编码.txt'); await fs.writeFile(filename, iconv.encode(novel(1000), 'gb18030')); await open(page, filename); await page.getByRole('button', { name: '添加书签', exact: true }).click();
  await tools(page); await page.getByRole('button', { name: 'TXT 编码', exact: true }).click(); await page.getByLabel('TXT 编码选择').selectOption('utf8'); await page.getByRole('button', { name: '预览编码', exact: true }).click(); await expect(page.getByRole('alert').first()).toContainText('解码'); await expect(page.getByRole('button', { name: '应用编码' })).toBeDisabled();
  await page.getByLabel('TXT 编码选择').selectOption('gbk'); await page.getByRole('button', { name: '预览编码', exact: true }).click(); await expect(page.getByLabel('编码预览正文')).toContainText('山间的风'); await page.getByRole('button', { name: '取消编码修改' }).click(); await expect(page.locator('.reader-page')).toContainText('山间的风');
  await page.getByRole('button', { name: 'TXT 编码', exact: true }).click(); await page.getByLabel('TXT 编码选择').selectOption('gb18030'); await page.getByRole('button', { name: '预览编码', exact: true }).click(); await page.getByRole('button', { name: '应用编码' }).click(); await expect(page.getByRole('dialog', { name: 'TXT 编码预览' })).toHaveCount(0); await page.reload(); await expect(page.locator('.reader-page')).toBeVisible();
  await tools(page); await page.getByRole('button', { name: 'TXT 编码', exact: true }).click(); await expect(page.getByLabel('TXT 编码选择')).toHaveValue('gb18030');
});

test('备份导出、冲突预览取消与重复合并、损坏备份保留原书', async ({ page }) => {
  const filename = path.join(directory, '备份.txt'); await fs.writeFile(filename, '书签和进度保存在本地'); await open(page, filename); await page.getByRole('button', { name: '添加书签', exact: true }).click(); await tools(page);
  const downloading = page.waitForEvent('download'); await page.getByRole('button', { name: '导出阅读数据', exact: true }).click(); const downloaded = await downloading; const backup = path.join(directory, 'backup.json'); await downloaded.saveAs(backup);
  const raw = JSON.parse(await fs.readFile(backup, 'utf8')); expect(raw.kind).toBe('jian-reader-backup'); expect(raw.state.timer).toEqual({ elapsedMs: 0, alarmAt: null });
  for (const confirm of [false, true, true]) {
    const picker = page.waitForEvent('filechooser'); await page.getByRole('button', { name: '导入阅读数据', exact: true }).click(); await (await picker).setFiles(backup); await expect(page.getByRole('dialog', { name: '数据导入预览' })).toContainText('1 本书');
    if (!confirm) await page.getByRole('button', { name: '取消导入' }).click();
    else { await page.getByLabel('冲突处理 备份.txt').selectOption('incoming'); await page.getByRole('button', { name: '确认合并' }).click(); await expect(page.getByRole('dialog', { name: '数据导入预览' })).toHaveCount(0); }
  }
  await fs.writeFile(backup, '{"kind":"jian-reader-backup","version":99}'); const picker = page.waitForEvent('filechooser'); await page.getByRole('button', { name: '导入阅读数据', exact: true }).click(); await (await picker).setFiles(backup); await expect(page.getByRole('alert').first()).toContainText('版本');
  await page.reload(); await expect(page.locator('.reader-page')).toContainText('书签和进度');
});
