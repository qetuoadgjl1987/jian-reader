import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: './tests/e2e', testMatch: 'performance.spec.ts', outputDir: 'test-results/performance/artifacts', workers: 1, timeout: 120_000, reporter: [['list']] });
