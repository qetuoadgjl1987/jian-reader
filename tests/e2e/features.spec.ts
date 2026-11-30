import { test, expect, type ElectronApplication, type Page } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { launch, temporary, select, close, state, scroll, topOffset, visibleOffset, novel } from './helpers';
import { makeEpub, makePdf } from '../fixtures/books';
import { fileId } from '../../src/main/identity';
import { FORMAT_LABEL } from '../../src/shared/types';

let directory: string, app: ElectronApplication | undefined;
test.beforeEach(async () => { directory = await temporary(); });
test.afterEach(async () => { if (app) await app.close().catch(() => {}); app = undefined; await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
async function pdfPositionVisible(page: Page, target: { offset: number; top: number }) {
  return page.locator('.pdf-viewport').evaluate((element, anchor) => {
    const sheet = element.querySelector<HTMLElement>(`[data-pdf-page="${anchor.offset}"]`);
    if (!sheet) return false;
    const rect = sheet.getBoundingClientRect(), viewport = element.getBoundingClientRect(), y = rect.top + rect.height * anchor.top;
    return y >= viewport.top - 50 && y <= viewport.bottom + 50;
  }, target);
}
test('EPUB、安全正文、可隐藏书库、独立书签以及重启后跳转与删除', async () => {
  const epub = path.join(directory, '山间来信.epub'), txt = path.join(directory, '随手读.txt');
  await fs.writeFile(epub, makeEpub()); await fs.writeFile(txt, novel());
  let running = await launch(directory); app = running.app; let { page } = running;
  await select(app, page, epub); await expect(page.locator('.text-block').first()).toContainText('第一章 初见');
  expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).epubExecuted)).toBeUndefined();
  await expect(page.getByRole('button', { name: '阅读 山间来信.epub', exact: true })).toContainText('山间来信');
  await scroll(page, 15000); const target = await topOffset(page); expect(target).toBeGreaterThan(1000);
  await page.getByRole('button', { name: '添加书签', exact: true }).click(); await expect(page.locator('.toast')).toContainText('已收藏');
  await page.getByRole('tab', { name: /^书签/ }).click(); await expect(page.locator('.bookmark-jump')).toHaveCount(1);
  await scroll(page, 3000); await page.locator('.bookmark-jump').click(); await expect.poll(() => visibleOffset(page, target)).toBe(true);
  await select(app, page, txt); await scroll(page, 9000); await page.getByRole('button', { name: '添加书签', exact: true }).click();
  await expect(page.locator('.bookmark-jump')).toHaveCount(1);
  await page.getByRole('tab', { name: /^我的书库/ }).click(); await page.getByRole('button', { name: '阅读 山间来信.epub', exact: true }).click();
  await expect(page.locator('.current-file')).toHaveText('山间来信.epub'); await expect.poll(() => visibleOffset(page, target)).toBe(true);
  await page.getByRole('button', { name: '隐藏阅读菜单' }).click(); await expect(page.getByRole('complementary', { name: '阅读菜单' })).toHaveCount(0);
  await page.getByRole('button', { name: '放大字号' }).click(); await expect.poll(() => visibleOffset(page, target)).toBe(true);
  await close(app); app = undefined;
  running = await launch(directory); app = running.app; page = running.page;
  await expect(page.getByRole('button', { name: '显示阅读菜单' })).toBeVisible(); await expect.poll(() => visibleOffset(page, target)).toBe(true);
  await page.getByRole('button', { name: '显示阅读菜单' }).click(); await page.getByRole('tab', { name: /^书签/ }).click(); await expect(page.locator('.bookmark-jump')).toHaveCount(1);
  await page.getByRole('button', { name: /^删除书签/ }).click(); await expect(page.locator('.bookmark-jump')).toHaveCount(0);
  await page.getByRole('tab', { name: /^我的书库/ }).click(); await page.getByRole('button', { name: '阅读 随手读.txt', exact: true }).click();
  await expect(page.locator('.current-file')).toHaveText('随手读.txt'); await page.getByRole('tab', { name: /^书签/ }).click(); await expect(page.locator('.bookmark-jump')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/library-bookmarks.png' });
});
test('PDF 保留图文分页，缩放、重排、书签和重启恢复页内位置', async () => {
  const filename = path.join(directory, '图文样本.pdf'); await fs.writeFile(filename, makePdf());
  let running = await launch(directory); app = running.app; let { page } = running;
  await select(app, page, filename); await expect(page.locator('.status-left')).toContainText('PDF · 3 页');
  await expect(page.locator('.textLayer').first()).toContainText('Reading page 1');
  await expect(page.locator('.textLayer').first()).toContainText('你好');
  const pixel = await page.locator('canvas').first().evaluate((canvas: HTMLCanvasElement) => [...canvas.getContext('2d')!.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height * 0.35), 1, 1).data]);
  expect(pixel[0]).toBeLessThan(150); expect(pixel[1]).toBeGreaterThan(pixel[0]);
  const height = await page.locator('[data-pdf-page="0"]').evaluate((element) => element.getBoundingClientRect().height);
  await scroll(page, height * 1.3 + 54);
  await page.getByRole('button', { name: '添加书签', exact: true }).click(); await expect(page.locator('.toast')).toContainText('已收藏');
  const stored = await state(directory), target = stored.files[stored.recent.id].bookmarks[0].anchor; expect(target.offset).toBeGreaterThan(0);
  await page.getByRole('button', { name: '放大页面' }).click(); await expect(page.getByLabel('页面缩放比例')).toHaveText('110%'); await expect.poll(() => pdfPositionVisible(page, target)).toBe(true);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(950, 740)); await page.waitForTimeout(250); await expect.poll(() => pdfPositionVisible(page, target)).toBe(true);
  await scroll(page, 0); await page.getByRole('tab', { name: /^书签/ }).click(); await page.locator('.bookmark-jump').click(); await expect.poll(() => pdfPositionVisible(page, target)).toBe(true);
  await page.screenshot({ path: 'test-results/pdf-reader.png' }); await close(app); app = undefined;
  running = await launch(directory); app = running.app; page = running.page;
  await expect(page.getByLabel('页面缩放比例')).toHaveText('110%'); await expect.poll(() => pdfPositionVisible(page, target)).toBe(true);
  const txt = path.join(directory, '正常.txt'); await fs.writeFile(txt, '仍可继续阅读'); await select(app, page, txt);
  await fs.unlink(filename); await page.getByRole('button', { name: '阅读 图文样本.pdf', exact: true }).click(); await expect(page.getByRole('alert')).toContainText('移动或删除'); await expect(page.locator('.text-block')).toHaveText('仍可继续阅读');
});
test('阅读计时、暂停重置、两种闹钟与最小化提醒，重启保留已读时间', async () => {
  let running = await launch(directory); app = running.app; let { page } = running;
  await page.getByRole('button', { name: '阅读计时与闹钟', exact: true }).click(); await page.getByRole('button', { name: '开始计时' }).click();
  await expect.poll(() => page.getByLabel('阅读计时', { exact: true }).textContent()).not.toBe('00:00:00');
  await page.getByRole('button', { name: '暂停计时' }).click(); const paused = await page.getByLabel('阅读计时', { exact: true }).textContent(); await page.waitForTimeout(1100); await expect(page.getByLabel('阅读计时', { exact: true })).toHaveText(paused!);
  await page.getByRole('button', { name: '重置计时' }).click(); await expect(page.getByLabel('阅读计时', { exact: true })).toHaveText('00:00:00');
  await page.getByLabel('提醒分钟数').fill('1'); await page.getByRole('button', { name: '设置提醒', exact: true }).click(); await expect(page.locator('.active-alarm')).toContainText('剩余');
  expect((await state(directory)).timer.alarmAt).toBeGreaterThan(Date.now()); await page.getByRole('button', { name: '取消提醒' }).click(); await expect(page.locator('.active-alarm')).toHaveCount(0);
  await page.getByRole('button', { name: '指定时间', exact: true }).click(); await page.getByLabel('闹钟时间').fill('23:59'); await page.getByRole('button', { name: '设置提醒', exact: true }).click();
  expect(new Date((await state(directory)).timer.alarmAt).getHours()).toBe(23); await page.getByRole('button', { name: '取消提醒' }).click();
  await page.screenshot({ path: 'test-results/reading-timer.png' });
  await app.evaluate(({ Notification, BrowserWindow }) => { Notification.prototype.show = function () { (globalThis as unknown as { alarmShown: boolean }).alarmShown = true; }; BrowserWindow.getAllWindows()[0].webContents.setAudioMuted(true); });
  await page.evaluate(() => window.reader.timer({ action: 'setAlarm', at: Date.now() + 1000 })); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
  await expect(page.getByRole('alertdialog')).toContainText('阅读提醒时间到了'); expect(await app.evaluate(() => (globalThis as unknown as { alarmShown: boolean }).alarmShown)).toBe(true);
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].restore(); BrowserWindow.getAllWindows()[0].focus(); }); await page.getByRole('button', { name: '知道了' }).click();
  await page.getByRole('button', { name: '开始计时' }).click(); await page.waitForTimeout(1200); await close(app); app = undefined;
  const saved = await state(directory); expect(saved.timer.elapsedMs).toBeGreaterThanOrEqual(1000); expect(saved.timer.alarmAt).toBeNull();
  running = await launch(directory); app = running.app; page = running.page; await page.getByRole('button', { name: '阅读计时与闹钟', exact: true }).click(); await expect(page.getByRole('button', { name: '开始计时' })).toBeVisible(); expect(await page.getByLabel('阅读计时', { exact: true }).textContent()).not.toBe('00:00:00');
});
test('旧版本数据迁移、受限书库读取与损坏新格式的恢复', async () => {
  const filename = path.join(directory, '旧书.txt'), text = novel(); await fs.writeFile(filename, text); const stat = await fs.stat(filename), id = fileId(filename);
  await fs.writeFile(path.join(directory, 'state.json'), JSON.stringify({ schemaVersion: 1, fontSize: 24, recent: { id, path: filename }, files: { [id]: { id, path: filename, size: stat.size, mtimeMs: stat.mtimeMs, length: text.length, readAt: 1, anchor: { offset: 1500, top: 0 } } } }));
  const running = await launch(directory); app = running.app; const { page } = running; await expect(page.getByLabel('当前字号')).toHaveText('24'); await expect.poll(() => visibleOffset(page, 1500)).toBe(true);
  await expect(page.getByRole('button', { name: '阅读 旧书.txt', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '添加书签', exact: true }).click(); await expect(page.locator('.toast')).toContainText('已收藏');
  await fs.appendFile(filename, '\n正文已经更新'); await select(app, page, filename); await expect(page.getByRole('alert')).toContainText('备份保留');
  await page.getByRole('tab', { name: /^书签/ }).click(); await expect(page.locator('.bookmark-jump')).toHaveCount(1);
  await page.getByRole('button', { name: '重置进度与书签', exact: true }).click(); await page.getByRole('button', { name: '确认重置', exact: true }).click(); await expect(page.locator('.bookmark-jump')).toHaveCount(0);
  expect((await page.evaluate((path) => window.reader.openLibrary(path), filename)).status).toBe('error');
  for (const [name, content, message] of [['损坏.epub', 'broken', 'EPUB'], ['损坏.pdf', '%PDF-1.7\nbroken', 'PDF'], ['未知.mobi', 'broken', FORMAT_LABEL]]) {
    const target = path.join(directory, name); await fs.writeFile(target, content); await select(app, page, target); await expect(page.getByRole('alert')).toContainText(message);
  }
  await select(app, page, filename); await expect(page.locator('.text-block').first()).toContainText('故事还很长');
  await close(app); app = undefined; expect((await state(directory)).schemaVersion).toBe(4);
});
