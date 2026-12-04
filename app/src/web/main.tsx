// 入口：起動データを読み、ストアを組み立てて描く。live は 3 秒ごとにサーバーから読み直す。
import { createRoot } from 'react-dom/client';
import type { View } from '../shared/model';
import { App } from './App';
import { createHttpApi } from './api';
import { type BootRead, readBoot } from './boot';
import { StoreProvider } from './context';
import { browserKnowledgeViewMemory, browserLayoutMemory } from './layout';
import { browserResumeMemory } from './resume';
import { browserFirstVisit, browserSeenRounds } from './seen';
import { createRontenStore, startPolling } from './store';
import { browserThemeMemory } from './theme';
import './styles/app.css';

async function loadBoot(): Promise<BootRead> {
  const read = readBoot(document);
  // 開発（vite の dev）だけ：置換されていない雛形は、見本の view で見る。本番のビルドでは、この枝ごと消える
  if (read.kind === 'placeholder' && import.meta.env.DEV) {
    const sample = await import('../../test/fixtures/view-sample.json');
    // JSON の import は文字の型が広がる（'static' → string）。形はテスト（test/web/fixture.test.ts）で確かめている
    const view = sample.default as unknown as View;
    return { kind: 'ok', boot: { mode: 'static', view } };
  }
  return read;
}

async function boot(): Promise<void> {
  const host = document.getElementById('app');
  if (!host) throw new Error('#app がありません');
  const root = createRoot(host);
  const read = await loadBoot();
  if (read.kind !== 'ok') {
    root.render(
      <div className="fatal">
        <h1>画面を始められません</h1>
        <p>{read.kind === 'placeholder' ? '起動データが埋め込まれていません（雛形のままです）。' : read.reason}</p>
      </div>,
    );
    return;
  }
  const { mode, view } = read.boot;
  const api = mode === 'live' ? createHttpApi() : null;
  const store = createRontenStore({
    mode,
    view,
    api,
    seen: browserSeenRounds(),
    themeMemory: browserThemeMemory(),
    layoutMemory: browserLayoutMemory(),
    knowledgeViewMemory: browserKnowledgeViewMemory(),
    resume: browserResumeMemory(),
    ...(mode === 'live' ? { firstVisit: browserFirstVisit() } : {}),
  });
  if (api) {
    if (!view) await store.getState().refresh();
    startPolling(store);
  }
  root.render(
    <StoreProvider store={store}>
      <App />
    </StoreProvider>,
  );
}

void boot();
