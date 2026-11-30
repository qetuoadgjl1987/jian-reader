import { _electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
export async function temporary() { return fs.mkdtemp(path.join(os.tmpdir(), 'jian-e2e-')); }
export async function launch(data: string, executablePath?: string, rendererUrl?: string) {
  const env: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === 'string')), READER_E2E: '1', READER_USER_DATA: data };
  delete env.ELECTRON_RUN_AS_NODE;
  if (rendererUrl) env.ELECTRON_RENDERER_URL = rendererUrl;
  else delete env.ELECTRON_RENDERER_URL;
  const app = await _electron.launch({ ...(executablePath ? { executablePath, args: [] } : { args: [path.resolve('out/main/index.js')] }), env });
  const page = await app.firstWindow();
  await page.locator('main').waitFor();
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  return { app, page };
}
export async function select(app: ElectronApplication, page: Page, filename: string | null) {
  await app.evaluate(({ dialog }, value) => { dialog.showOpenDialog = async () => ({ canceled: value === null, filePaths: value ? [value] : [] }); }, filename);
  await page.getByRole('button', { name: '打开文件', exact: true }).click();
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
}
export async function close(app: ElectronApplication) {
  const closed = app.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.close(); });
  await closed;
}
export async function state(data: string) { return JSON.parse(await fs.readFile(path.join(data, 'state.json'), 'utf8')); }
export async function scroll(page: Page, value = 18000) {
  await page.locator('.reader-viewport').evaluate((element, y) => { element.dispatchEvent(new WheelEvent('wheel', { bubbles: true })); element.scrollTop = y; }, value);
  await page.waitForTimeout(300);
}
export async function topOffset(page: Page) {
  return page.locator('.reader-viewport').evaluate((element) => {
    const top = element.getBoundingClientRect().top;
    const node = [...element.querySelectorAll<HTMLElement>('[data-block]')].find((item) => item.getBoundingClientRect().bottom > top + 2)!;
    const text = node.firstChild!, range = document.createRange();
    let lo = 0, hi = text.textContent!.length - 1;
    while (lo < hi) { const mid = (lo + hi) >>> 1; range.setStart(text, mid); range.setEnd(text, mid + 1); if (range.getBoundingClientRect().bottom <= top + 2) lo = mid + 1; else hi = mid; }
    return Number(node.dataset.start) + lo;
  });
}
export async function visibleOffset(page: Page, offset: number) {
  return page.locator('.reader-viewport').evaluate((element, target) => {
    const node = [...element.querySelectorAll<HTMLElement>('[data-block]')].find((item) => Number(item.dataset.start) <= target && Number(item.dataset.end) > target);
    if (!node?.firstChild) return false;
    const range = document.createRange(), local = target - Number(node.dataset.start);
    range.setStart(node.firstChild, local); range.setEnd(node.firstChild, local + 1);
    const rect = range.getBoundingClientRect(), viewport = element.getBoundingClientRect();
    return rect.bottom >= viewport.top - 50 && rect.top <= viewport.bottom + 50;
  }, offset);
}
export const novel = (lines = 6000) => Array.from({ length: lines }, (_, i) => `　　第${String(i).padStart(5, '0')}段：山间的风吹过树梢，她合上书，又翻到下一页。故事还很长，我们慢慢读。\n${i % 7 === 0 ? '\n' : ''}`).join('');
