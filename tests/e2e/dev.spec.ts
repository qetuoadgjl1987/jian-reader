import { test, expect } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { launch, temporary, select, close } from './helpers';
import { makePdf } from '../fixtures/books';
test('开发服务器中的 React 入口与受限 IPC 正常工作', async () => {
  const directory = await temporary(); const running = await launch(directory, undefined, 'http://127.0.0.1:5173');
  try {
    await expect(running.page.getByRole('heading')).toHaveText('好故事，从这里翻开');
    const filename = path.join(directory, 'dev.txt'); await fs.writeFile(filename, '开发模式也能阅读');
    await select(running.app, running.page, filename); await expect(running.page.locator('.text-block')).toHaveText('开发模式也能阅读');
    const pdf = path.join(directory, '中文.pdf'); await fs.writeFile(pdf, makePdf()); await select(running.app, running.page, pdf); await expect(running.page.locator('.textLayer').first()).toContainText('你好');
    await close(running.app);
  } finally {
    await running.app.close().catch(() => {});
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
