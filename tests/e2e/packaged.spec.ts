import { test, expect } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { launch, temporary, select, close, scroll, topOffset, visibleOffset, novel } from './helpers';
test('Windows 打包/安装产物：文件访问、数据目录、字号与重启进度', async () => {
  const executablePath = process.env.READER_PACKAGED_EXE || path.resolve('release/win-unpacked/简读.exe');
  await fs.access(executablePath);
  const directory = await temporary(), data = path.join(directory, 'data'); await fs.mkdir(data);
  const filename = path.join(directory, '本地小说.txt'); await fs.writeFile(filename, novel());
  let running: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    running = await launch(data, executablePath);
    expect(await running.app.evaluate(({ app }) => app.isPackaged)).toBe(true);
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
