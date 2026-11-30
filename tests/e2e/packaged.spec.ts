import { test, expect } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { launch, temporary, select, close, scroll, topOffset, visibleOffset, novel } from './helpers';
import { makeEpub, makePdf } from '../fixtures/books';
test('Windows 打包/安装产物：文件访问、数据目录、字号与重启进度', async () => {
  const executablePath = process.env.READER_PACKAGED_EXE || path.resolve('release/win-unpacked/简读.exe');
  await fs.access(executablePath);
  const directory = await temporary(), data = path.join(directory, 'data'); await fs.mkdir(data);
  const filename = path.join(directory, '本地小说.txt'); await fs.writeFile(filename, novel());
  let running: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    running = await launch(data, executablePath);
    expect(await running.app.evaluate(({ app }) => app.isPackaged)).toBe(true);
    expect(await running.app.evaluate(({ app }) => app.getVersion())).toBe('1.1.0');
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
