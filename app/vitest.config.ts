import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    environment: 'node', // 画面のテストは、ファイルの先頭に `// @vitest-environment jsdom`
    setupFiles: ['test/setup/web.ts'],
  },
});
