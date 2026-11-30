import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: './tests/e2e', testMatch: 'packaged.spec.ts', outputDir: 'test-results/packaged', workers: 1, timeout: 60_000, reporter: [['list']] });
