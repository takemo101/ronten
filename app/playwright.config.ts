// 実際のブラウザ（システムの Chrome）での e2e。ブラウザのダウンロードはしない。
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.ts',
  workers: 4,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: 'test-results',
  use: { viewport: { width: 1100, height: 850 }, channel: 'chrome', trace: 'off', screenshot: 'off', video: 'off' },
});
