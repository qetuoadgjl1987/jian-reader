import { test, expect } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { launch, temporary, select, close, scroll, topOffset, visibleOffset, novel } from './helpers';

test('5 MiB / 20 MiB 打开、滚动、重排、落盘重启及 Chromium 时间线', async () => {
  const directory = await temporary();
  const results: Record<string, unknown>[] = [];
  let running: Awaited<ReturnType<typeof launch>> | undefined;
  await fs.mkdir('test-results/performance', { recursive: true });
  try {
    running = await launch(directory);
    const { page, app } = running;
    for (const mib of [5, 20]) {
      const source = novel(2000), sourceBytes = Buffer.from(source), target = mib * 1024 * 1024;
      const bytes = Buffer.concat(Array.from({ length: Math.ceil(target / sourceBytes.length) }, () => sourceBytes));
      // Whole UTF-8 paragraphs, at least the requested size.
      const filename = path.join(directory, `${mib}MiB.txt`); await fs.writeFile(filename, bytes);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Tracing.start', { categories: 'devtools.timeline,toplevel', transferMode: 'ReturnAsStream' });
      await page.evaluate(() => {
        const state = window as unknown as { longTasks: number[]; observer: PerformanceObserver };
        state.longTasks = [];
        state.observer = new PerformanceObserver((list) => state.longTasks.push(...list.getEntries().map((entry) => entry.duration)));
        state.observer.observe({ type: 'longtask', buffered: false });
      });
      const started = performance.now();
      await select(app, page, filename);
      await expect(page.locator('.current-file')).toHaveText(path.basename(filename));
      await expect(page.locator('.text-block').first()).toContainText('山间的风');
      await expect.poll(() => page.locator('.reader-viewport').evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
      const openMs = performance.now() - started;
      await page.waitForTimeout(250);
      for (let i = 1; i <= 12; i++) await scroll(page, i * 2000);
      const maxFrameGapMs = await page.locator('.reader-viewport').evaluate(async (element) => {
        let previous = performance.now(), maxGap = 0;
        for (let i = 0; i < 90; i++) {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          const now = performance.now(); maxGap = Math.max(maxGap, now - previous); previous = now;
          element.scrollTop += 400;
        }
        return maxGap;
      });
      await page.waitForTimeout(250);
      const deepScroll = await page.locator('.reader-viewport').evaluate((element) => element.scrollHeight * 0.77);
      await scroll(page, deepScroll);
      const offset = await topOffset(page);
      expect(offset).toBeGreaterThan(mib === 5 ? 500_000 : 2_000_000);
      await page.getByRole('button', { name: '放大字号' }).click();
      await expect.poll(() => visibleOffset(page, offset)).toBe(true);
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 740), mib === 5 ? 720 : 980);
      await page.waitForTimeout(350);
      await expect.poll(() => visibleOffset(page, offset)).toBe(true);
      const longTasks = await page.evaluate(() => {
        const state = window as unknown as { longTasks: number[]; observer: PerformanceObserver }; state.observer.disconnect(); return state.longTasks;
      });
      const completed = new Promise<string>((resolve, reject) => cdp.once('Tracing.tracingComplete', (event) => event.stream ? resolve(event.stream) : reject(new Error('Missing trace stream'))));
      await cdp.send('Tracing.end');
      const stream = await completed; let trace = '';
      while (true) { const chunk = await cdp.send('IO.read', { handle: stream }); trace += chunk.data; if (chunk.eof) break; }
      await cdp.send('IO.close', { handle: stream });
      await fs.writeFile(`test-results/performance/${mib}MiB-trace.json`, trace);
      const tasks = JSON.parse(trace).traceEvents.filter((event: { name: string; dur?: number }) => event.name === 'ThreadControllerImpl::RunTask' || event.name === 'RunTask');
      const traceMaxTaskMs = Math.max(0, ...tasks.map((event: { dur?: number }) => (event.dur || 0) / 1000));
      results.push({ mib, bytes: bytes.length, openMs: Math.round(openMs), maxLongTaskMs: Math.max(0, ...longTasks), traceMaxTaskMs, maxFrameGapMs: Math.round(maxFrameGapMs), mountedBlocks: await page.locator('[data-block]').count(), offset });
      await cdp.detach();
      expect(openMs).toBeLessThan(mib === 5 ? 2000 : 5000);
      expect(Math.max(0, ...longTasks)).toBeLessThan(200);
      expect(traceMaxTaskMs).toBeLessThan(200);
      expect(maxFrameGapMs).toBeLessThan(200);
    }
    const lastOffset = await topOffset(page);
    await close(app); running = undefined;
    running = await launch(directory);
    await expect.poll(() => visibleOffset(running!.page, lastOffset)).toBe(true);
    const report = { date: new Date().toISOString(), platform: `${os.platform()} ${os.release()} ${os.arch()}`, cpu: os.cpus()[0].model, logicalCpus: os.cpus().length, memoryGiB: Math.round(os.totalmem() / 1024 ** 3), electron: await running.app.evaluate(() => process.versions.electron), results };
    await fs.writeFile('test-results/performance/results.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await close(running.app); running = undefined;
  } finally {
    if (running) await running.app.close().catch(() => {});
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
