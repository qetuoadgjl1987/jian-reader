import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/e2e', testMatch: ['reader.spec.ts', 'features.spec.ts', 'incremental.spec.ts', 'formats.spec.ts', 'experience.spec.ts'], outputDir: 'test-results/e2e', workers: 1,
  timeout: 45_000, expect: { timeout: 10_000 },
  reporter: [['list']], use: { trace: 'retain-on-failure' }
});
