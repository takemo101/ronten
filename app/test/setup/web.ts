// jsdom のテストだけで、DOM の掃除と jest-dom を入れる（node 環境のテストでは、何もしない）
import { afterEach } from 'vitest';

if (typeof document !== 'undefined') {
  const { cleanup } = await import('@testing-library/react');
  await import('@testing-library/jest-dom/vitest');
  afterEach(() => cleanup());
}
