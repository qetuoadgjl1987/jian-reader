import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/e2e', testMatch: 'dev.spec.ts', outputDir: 'test-results/dev', workers: 1,
  timeout: 30_000, reporter: [['list']],
  webServer: { command: 'node scripts/dev-server.mjs', url: 'http://127.0.0.1:5173', timeout: 30_000 }
});
