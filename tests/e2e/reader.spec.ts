import { test, expect, type ElectronApplication } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import iconv from 'iconv-lite';
import { launch, temporary, select, close, state, scroll, topOffset, visibleOffset, novel } from './helpers';
let directory: string, app: ElectronApplication | undefined;
test.beforeEach(async () => { directory = await temporary(); });
test.afterEach(async () => { if (app) { await app.close().catch(() => {}); app = undefined; } await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
test('首次启动、真实文件选择、编码、空白保留、纯文本与沙箱安全', async () => {
  const running = await launch(directory); app = running.app; const { page } = running;
  await expect(page.getByRole('heading')).toHaveText('好故事，从这里翻开');
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).toContain("script-src 'self' 'wasm-unsafe-eval';");
  await page.screenshot({ path: 'test-results/welcome.png' });
  for (const encoding of ['utf8', 'gbk', 'gb18030']) {
    const text = `　　你好，世界！\r\n\r\n<script>window.pwned=true</script>\n${encoding === 'gb18030' ? '𠀀😀' : '结束'}`;
    const filename = path.join(directory, `${encoding}.txt`); await fs.writeFile(filename, iconv.encode(text, encoding));
    await select(app, page, filename);
    await expect(page.locator('.text-block').first()).toHaveText(text.replace(/\r\n/g, '\n'), { useInnerText: false });
    expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).pwned)).toBeUndefined();
    expect(await page.evaluate(() => typeof (window as unknown as Record<string, unknown>).require)).toBe('undefined');
  }
  await page.evaluate(() => { window.open('https://example.com'); });
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  await page.screenshot({ path: 'test-results/reader.png' });
});
test('字号、窗口重排、文件独立进度、退出刷新与跨启动恢复', async () => {
  const a = path.join(directory, 'a', '同名.txt'), b = path.join(directory, 'b', '同名.txt');
  await fs.mkdir(path.dirname(a)); await fs.mkdir(path.dirname(b)); await fs.writeFile(a, novel()); await fs.writeFile(b, novel());
  let running = await launch(directory); app = running.app; let { page } = running;
  await select(app, page, a); await scroll(page);
  const before = await topOffset(page); expect(before).toBeGreaterThan(1000);
  await page.getByRole('button', { name: '放大字号' }).click();
  await expect(page.getByLabel('当前字号')).toHaveText('22');
  await expect.poll(() => visibleOffset(page, before)).toBe(true);
  await page.waitForTimeout(200);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(620, 650));
  await expect.poll(() => visibleOffset(page, before)).toBe(true);
  await page.waitForTimeout(250);
  expect(await page.locator('.reader-viewport').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await select(app, page, b); await page.waitForTimeout(250); expect(await topOffset(page)).toBe(0);
  await scroll(page, 8000); const bOffset = await topOffset(page);
  await select(app, page, a); await expect.poll(() => visibleOffset(page, before)).toBe(true);
  await select(app, page, b); await expect.poll(() => visibleOffset(page, bOffset)).toBe(true);
  await scroll(page, 22000); const last = await topOffset(page);
  // Close before the 500 ms debounce: the close handshake must flush the latest DOM anchor.
  await close(app); app = undefined;
  const saved = await state(directory); expect(saved.fontSize).toBe(22); expect(saved.files[saved.recent.id].anchor.offset).toBeGreaterThan(1000);
  running = await launch(directory); app = running.app; page = running.page;
  await expect(page.getByLabel('当前字号')).toHaveText('22');
  await expect.poll(() => visibleOffset(page, last)).toBe(true);
  expect(saved.files[saved.recent.id].anchor.offset).toBe(last);
});
test('字号上下限及长段落自动换行', async () => {
  const filename = path.join(directory, 'long.txt'); await fs.writeFile(filename, '长'.repeat(20000));
  const running = await launch(directory); app = running.app; const { page } = running; await select(app, page, filename);
  for (let i = 0; i < 6; i++) await page.getByRole('button', { name: '放大字号' }).click();
  await expect(page.getByRole('button', { name: '放大字号' })).toBeDisabled();
  await expect(page.getByLabel('当前字号')).toHaveText('32');
  for (let i = 0; i < 9; i++) await page.getByRole('button', { name: '缩小字号' }).click();
  await expect(page.getByRole('button', { name: '缩小字号' })).toBeDisabled();
  await expect(page.getByLabel('当前字号')).toHaveText('14');
  expect(await page.locator('.reader-viewport').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});
test('取消、空文件、损坏、不可读与删除文件都有提示，仍可继续阅读', async () => {
  const running = await launch(directory); app = running.app; const { page } = running;
  const normal = path.join(directory, '正常.txt'); await fs.writeFile(normal, '正常内容'); await select(app, page, normal);
  await select(app, page, null); await expect(page.locator('.text-block')).toHaveText('正常内容');
  for (const [name, content] of [['零字节', ''], ['空白', '　 \n\t']]) {
    const filename = path.join(directory, `${name}.txt`); await fs.writeFile(filename, content); await select(app, page, filename);
    await expect(page.getByRole('heading')).toHaveText('这一页，还是空白');
  }
  const broken = path.join(directory, 'broken.txt'); await fs.writeFile(broken, Buffer.from([0, 1, 255])); await select(app, page, broken);
  await expect(page.getByRole('alert')).toContainText('解码');
  const folder = path.join(directory, 'folder.txt'); await fs.mkdir(folder); await select(app, page, folder);
  await expect(page.getByRole('alert')).toContainText('不是可读取');
  await select(app, page, path.join(directory, 'missing.txt')); await expect(page.getByRole('alert')).toContainText('移动或删除');
  await select(app, page, normal); await expect(page.locator('.text-block')).toHaveText('正常内容');
  await close(app); app = undefined; await fs.unlink(normal);
  const restored = await launch(directory); app = restored.app;
  await expect(restored.page.getByRole('alert')).toContainText('移动或删除');
  await select(app, restored.page, broken); await expect(restored.page.getByRole('alert')).toContainText('解码');
});
test('正文变化保护进度，确认后才重置；损坏设置保留副本后恢复默认', async () => {
  const filename = path.join(directory, 'book.txt'); await fs.writeFile(filename, novel());
  let running = await launch(directory); app = running.app; await select(app, running.page, filename); await scroll(running.page); await close(app); app = undefined;
  await fs.appendFile(filename, '\n新增的结尾');
  running = await launch(directory); app = running.app;
  await expect(running.page.getByRole('alert')).toContainText('旧进度和书签已备份保留');
  expect(await topOffset(running.page)).toBeGreaterThan(1000);
  await running.page.getByRole('button', { name: '重置进度与书签', exact: true }).click();
  await running.page.getByRole('button', { name: '确认重置', exact: true }).click();
  await expect.poll(() => topOffset(running.page)).toBe(0);
  await close(app); app = undefined;
  await fs.writeFile(path.join(directory, 'state.json'), '{bad');
  running = await launch(directory); app = running.app;
  await expect(running.page.getByRole('alert')).toContainText('损坏');
  await expect(running.page.getByRole('heading')).toHaveText('好故事，从这里翻开');
  expect((await fs.readdir(directory)).some((name) => name.startsWith('state.json.corrupt-'))).toBe(true);
  await select(app, running.page, filename); await expect(running.page.locator('.text-block').first()).toContainText('第00000段');
});
test('快速打开时丢弃过期结果，通信不接受任意文件路径', async () => {
  const a = path.join(directory, 'a.txt'), b = path.join(directory, 'b.txt'); await fs.writeFile(a, novel(100000)); await fs.writeFile(b, '最终文件');
  const running = await launch(directory); app = running.app;
  await app.evaluate(({ dialog }, paths) => { let index = 0; dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [paths[index++]] }); }, [a, b]);
  const statuses = await running.page.evaluate(async () => { const first = window.reader.openFile(); await new Promise((resolve) => setTimeout(resolve, 40)); const second = window.reader.openFile(); return (await Promise.all([first, second])).map((r) => r.status); });
  expect(statuses).toEqual(['stale', 'opened']);
  const saved = await state(directory); expect(saved.recent.path).toBe(b);
  const result = await running.page.evaluate(() => window.reader.save({ fontSize: 20, position: { id: 'not-authorized', anchor: { offset: 1, top: 0 } } }));
  expect(result.error).toBeTruthy();
  expect(Object.keys(await running.page.evaluate(() => Object.fromEntries(Object.keys(window.reader).map((key) => [key, true]))))).not.toContain('readFile');
  await select(app, running.page, b); await expect(running.page.locator('.text-block')).toHaveText('最终文件');
});
test('读取权限失败、写入失败有清晰提示，恢复权限后仍能保存', async () => {
  const filename = path.join(directory, '权限.txt'); await fs.writeFile(filename, novel());
  const running = await launch(directory); app = running.app; const { page } = running;
  await app.evaluate(async (_, target) => {
    const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs'); const original = fs.promises.readFile;
    fs.promises.readFile = ((name: unknown, ...args: unknown[]) => {
      if (name === target) return Promise.reject(Object.assign(new Error('denied'), { code: 'EACCES' }));
      return (original as Function)(name, ...args);
    }) as typeof original;
  }, filename);
  await select(app, page, filename); await expect(page.getByRole('alert')).toContainText('没有权限');
  // Re-launch removes the injected filesystem failure without adding testing APIs to the product.
  await close(app); app = undefined;
  const restored = await launch(directory); app = restored.app;
  await select(app, restored.page, filename); await expect(restored.page.locator('.text-block').first()).toContainText('第00000段');
  await app.evaluate(async (_, target) => {
    const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs'); const original = fs.promises.rename;
    (globalThis as unknown as { restoreRename: () => void }).restoreRename = () => { fs.promises.rename = original; };
    fs.promises.rename = (async (from, to) => {
      if (to === target) throw Object.assign(new Error('denied'), { code: 'EACCES' });
      return original(from, to);
    }) as typeof original;
  }, path.join(directory, 'state.json'));
  await restored.page.getByRole('button', { name: '放大字号' }).click();
  await expect(restored.page.getByRole('alert')).toContainText('无法保存');
  await expect(restored.page.getByLabel('当前字号')).toHaveText('22');
  await app.evaluate(() => (globalThis as unknown as { restoreRename: () => void }).restoreRename());
  await restored.page.getByRole('button', { name: '放大字号' }).click();
  await close(app); app = undefined;
  expect((await state(directory)).fontSize).toBe(24);
});
test('第二次启动聚焦现有实例，退出保存失败会明确告知用户', async () => {
  const running = await launch(directory); app = running.app;
  const pid = await app.evaluate(() => process.pid);
  const result = await app.evaluate(async ({ app }, data) => {
    const { spawn } = process.getBuiltinModule('node:child_process') as typeof import('node:child_process');
    return await new Promise<{ exitCode: number | null; focused: boolean }>((resolve) => {
      let focused = false;
      app.once('second-instance', () => { focused = true; });
      const child = spawn(process.execPath, [app.getAppPath()], { env: { ...process.env, READER_E2E: '1', READER_USER_DATA: data }, windowsHide: true });
      child.once('exit', (exitCode) => resolve({ exitCode, focused }));
    });
  }, directory);
  expect(result).toEqual({ exitCode: 0, focused: true });
  expect(await app.evaluate(() => process.pid)).toBe(pid);
  const notice = path.join(directory, 'close-warning.txt');
  await app.evaluate(async ({ dialog }, notice) => {
    const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs');
    fs.promises.writeFile = (async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); }) as typeof fs.promises.writeFile;
    dialog.showMessageBoxSync = ((_window: unknown, options: Electron.MessageBoxSyncOptions) => { fs.writeFileSync(notice, options.message); return 0; }) as typeof dialog.showMessageBoxSync;
  }, notice);
  await close(app); app = undefined;
  expect(await fs.readFile(notice, 'utf8')).toContain('无法保存');
});
