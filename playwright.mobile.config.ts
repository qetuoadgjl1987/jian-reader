import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/mobile', outputDir: 'test-results/mobile', workers: 1, timeout: 60000, expect: { timeout: 12000 }, reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:5174', browserName: 'chromium', trace: 'retain-on-failure', hasTouch: true },
  projects: [
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2 } },
    { name: 'small-phone', use: { viewport: { width: 360, height: 740 }, isMobile: true, deviceScaleFactor: 2 } },
    { name: 'tablet', use: { viewport: { width: 1024, height: 1366 }, isMobile: true, deviceScaleFactor: 1 } }
  ],
  webServer: { command: 'npx vite preview --config vite.android.config.mts --host 127.0.0.1 --port 5174', url: 'http://127.0.0.1:5174', reuseExistingServer: true, timeout: 30000 }
});
