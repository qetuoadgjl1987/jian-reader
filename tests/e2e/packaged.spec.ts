import { test, expect } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { launch, temporary, select, close, scroll, topOffset, visibleOffset, novel } from './helpers';
import { makeEpub, makePdf, makeRichEpub } from '../fixtures/books';
import { makeDocx, makeOdt, makeMarkdown, makeRtf, png } from '../fixtures/formats';
test('1.3 产物离线新增六种格式、专注全屏、编码及数据备份', async () => {
  const executablePath = process.env.READER_PACKAGED_EXE || path.resolve('release/win-unpacked/简读.exe');
  const directory = await temporary(), data = path.join(directory, 'data'), backup = path.join(directory, 'backup.json');
  let running: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    await fs.writeFile(path.join(directory, 'picture.png'), png);
    running = await launch(data, executablePath); await running.page.context().setOffline(true);
    for (const [name, input] of [['文档.docx', makeDocx(20)], ['文档.odt', makeOdt(20)], ['文档.md', makeMarkdown(20)], ['文档.rtf', makeRtf(20)], ['文章.html', '<main><h1>离线文章</h1><p>中文正文</p><img src="picture.png" alt="本地插图"></main>']] as const) {
      const filename = path.join(directory, name); await fs.writeFile(filename, input); await select(running.app, running.page, filename); await expect(running.page.locator('.reader-page')).toBeVisible();
      if (['docx', 'odt', 'md', 'html'].some((ext) => name.endsWith(ext))) expect(await running.page.locator('.text-block img').first().evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
    }
    await select(running.app, running.page, path.resolve('tests/fixtures/doc/chinese.doc')); await expect(running.page.locator('.reader-page')).toContainText('这是一个用来测试');
    const txt = path.join(directory, '文本.txt'); await fs.writeFile(txt, '独立阅读正文'); await select(running.app, running.page, txt);
    await running.page.getByRole('button', { name: 'TXT 编码', exact: true }).click(); await running.page.getByLabel('TXT 编码选择').selectOption('utf8'); await running.page.getByRole('button', { name: '预览编码', exact: true }).click(); await expect(running.page.getByLabel('编码预览正文')).toContainText('独立阅读正文'); await running.page.getByRole('button', { name: '应用编码' }).click();
    await running.page.getByRole('button', { name: '专注阅读', exact: true }).click(); await expect(running.page.getByRole('button', { name: '退出专注 · Esc' })).toBeVisible(); await running.page.keyboard.press('Escape');
    await running.page.keyboard.press('F11'); await expect.poll(() => running!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen())).toBe(true); await running.page.keyboard.press('Escape');
    await running.app.evaluate(({ dialog }, filename) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: filename }); }, backup);
    await running.page.getByRole('button', { name: '导出阅读数据', exact: true }).click(); await expect.poll(() => fs.stat(backup).then(() => true).catch(() => false)).toBe(true);
    await running.app.evaluate(({ dialog }, filename) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] }); }, backup);
    await running.page.getByRole('button', { name: '导入阅读数据', exact: true }).click(); await expect(running.page.getByRole('dialog', { name: '数据导入预览' })).toContainText('7 本书'); await running.page.getByRole('button', { name: '确认合并' }).click(); await expect(running.page.getByRole('dialog', { name: '数据导入预览' })).toHaveCount(0);
    await running.page.screenshot({ path: 'test-results/packaged-1.3.png' }); await close(running.app); running = undefined;
    running = await launch(data, executablePath); await expect(running.page.locator('.reader-page')).toContainText('独立阅读正文'); await close(running.app); running = undefined;
  } finally { if (running) await running.app.close().catch(() => {}); await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
test('Windows 打包/安装产物：文件访问、数据目录、字号与重启进度', async () => {
  const executablePath = process.env.READER_PACKAGED_EXE || path.resolve('release/win-unpacked/简读.exe');
  await fs.access(executablePath);
  const directory = await temporary(), data = path.join(directory, 'data'); await fs.mkdir(data);
  const filename = path.join(directory, '本地小说.txt'); await fs.writeFile(filename, novel());
  let running: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    running = await launch(data, executablePath);
    expect(await running.app.evaluate(({ app }) => app.isPackaged)).toBe(true);
    const manifest = JSON.parse(await fs.readFile('package.json', 'utf8'));
    expect(await running.app.evaluate(({ app }) => app.getVersion())).toBe(manifest.version);
    expect(await running.app.evaluate(({ app }) => app.getPath('userData'))).toBe(data);
    await select(running.app, running.page, filename); await scroll(running.page, 15000);
    expect(await topOffset(running.page)).toBeGreaterThan(1000);
    await running.page.getByRole('button', { name: '放大字号' }).click();
    await running.page.waitForTimeout(350); const offset = await topOffset(running.page);
    expect(offset).toBeGreaterThan(1000);
    await running.page.screenshot({ path: 'test-results/packaged-reader.png' });
    await close(running.app); running = undefined;
    expect((await fs.readdir(directory)).sort()).toEqual(['data', '本地小说.txt'].sort());
    expect(JSON.parse(await fs.readFile(path.join(data, 'state.json'), 'utf8')).fontSize).toBe(22);
    running = await launch(data, executablePath);
    await expect(running.page.getByLabel('当前字号')).toHaveText('22');
    await expect.poll(() => visibleOffset(running!.page, offset)).toBe(true);
    await close(running.app); running = undefined;
  } finally {
    if (running) await running.app.close().catch(() => {});
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
test('1.2 产物离线图文、目录、全文搜索、主题及书签跨启动', async () => {
  const executablePath = process.env.READER_PACKAGED_EXE || path.resolve('release/win-unpacked/简读.exe');
  const directory = await temporary(), data = path.join(directory, 'data'), filename = path.join(directory, '离线图文.epub'); await fs.mkdir(data); await fs.writeFile(filename, makeRichEpub());
  let running: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    running = await launch(data, executablePath); await running.page.context().setOffline(true);
    await select(running.app, running.page, filename); await expect(running.page.getByRole('img', { name: '山间插图' })).toBeVisible(); expect(await running.page.getByRole('img', { name: '山间插图' }).evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await running.page.getByRole('tab', { name: '目录', exact: true }).click(); await expect(running.page.locator('.toc-list').first()).toContainText('开篇目录');
    await running.page.keyboard.press('Control+f'); await running.page.getByLabel('书内搜索关键词').fill('乙第01499段'); await expect(running.page.getByLabel('搜索结果数量')).toHaveText('1 / 1'); await expect(running.page.locator('mark.search-hit')).toBeInViewport();
    await running.page.getByRole('button', { name: '关闭搜索' }).click(); await running.page.getByRole('button', { name: '添加书签', exact: true }).click(); await expect(running.page.locator('.toast')).toContainText('已收藏');
    await running.page.getByRole('button', { name: '排版与主题', exact: true }).click(); await running.page.getByLabel('主题', { exact: true }).selectOption('dark'); await running.page.getByLabel('正文行距').selectOption('2.3'); await running.page.getByRole('button', { name: '关闭阅读设置' }).click();
    await close(running.app); running = undefined;
    running = await launch(data, executablePath); await expect(running.page.locator('.app-shell')).toHaveAttribute('data-theme', 'dark'); await running.page.getByRole('tab', { name: /^书签/ }).click(); await expect(running.page.locator('.bookmark-jump')).toHaveCount(1); await running.page.locator('.bookmark-jump').click(); await expect(running.page.locator('.text-block').filter({ hasText: '乙第01499段' })).toBeInViewport();
    await close(running.app); running = undefined;
  } finally { if (running) await running.app.close().catch(() => {}); await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
test('Windows 产物包含 EPUB 依赖、PDF 工作线程与字体，书库、书签、计时跨启动可用', async () => {
  const executablePath = process.env.READER_PACKAGED_EXE || path.resolve('release/win-unpacked/简读.exe');
  const directory = await temporary(), data = path.join(directory, 'data'); await fs.mkdir(data);
  const epub = path.join(directory, '中文电子书.epub'), pdf = path.join(directory, '图文.pdf'); await fs.writeFile(epub, makeEpub()); await fs.writeFile(pdf, makePdf());
  let running: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    running = await launch(data, executablePath); await select(running.app, running.page, epub); await expect(running.page.locator('.text-block').first()).toContainText('第一章 初见');
    expect(await running.app.evaluate(({ app }) => {
      const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs'), path = process.getBuiltinModule('node:path') as typeof import('node:path');
      return ['cmaps/Adobe-GB1-UCS2.bcmap', 'standard_fonts/LiberationSans-Regular.ttf', 'wasm/openjpeg.wasm'].every((asset) => fs.existsSync(path.join(app.getAppPath(), 'out/renderer/pdf', asset)));
    })).toBe(true);
    await select(running.app, running.page, pdf); await expect(running.page.locator('.textLayer').first()).toContainText('Reading page 1');
    await expect(running.page.locator('.textLayer').first()).toContainText('你好');
    await running.page.getByRole('button', { name: '添加书签', exact: true }).click(); await expect(running.page.locator('.toast')).toContainText('已收藏');
    await running.page.getByRole('button', { name: '阅读计时与闹钟', exact: true }).click(); await running.page.getByRole('button', { name: '开始计时' }).click(); await running.page.waitForTimeout(1100);
    await close(running.app); running = undefined;
    const stored = JSON.parse(await fs.readFile(path.join(data, 'state.json'), 'utf8')); expect(Object.keys(stored.files)).toHaveLength(2); expect(stored.timer.elapsedMs).toBeGreaterThanOrEqual(1000);
    running = await launch(data, executablePath); await expect(running.page.locator('.status-left')).toContainText('PDF · 3 页');
    await running.page.getByRole('tab', { name: /^书签/ }).click(); await expect(running.page.locator('.bookmark-jump')).toHaveCount(1);
    await running.page.getByRole('tab', { name: /^我的书库/ }).click(); await running.page.getByRole('button', { name: '阅读 中文电子书.epub', exact: true }).click(); await expect(running.page.locator('.text-block').first()).toContainText('第一章 初见');
    await close(running.app); running = undefined;
  } finally {
    if (running) await running.app.close().catch(() => {});
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
