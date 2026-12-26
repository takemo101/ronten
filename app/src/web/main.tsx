// 入口：起動データを読み、ストアを組み立てて描く。live は 3 秒ごとにサーバーから読み直し、AI が答えたら知らせる（設定したとき）。
// host（ホスト型）は 15 秒ごとに読み直す（ほかの人の op と未取り込みの数を見る。AI の答えは来ないので、知らせは無い）。
import { createRoot } from 'react-dom/client';
import { viewSchema } from '../shared/model/viewSchema';
import { App } from './App';
import { agentText } from './aiTurn';
import { createAgentApi, createHttpApi } from './api';
import { type BootRead, readBoot } from './boot';
import { StoreProvider } from './context';
import { browserDensityMemory } from './density';
import { browserLayoutMemory } from './layout';
import { browserNotifyMemory, createNotifier } from './notify';
import { browserResumeMemory } from './resume';
import { startRouting } from './route';
import { browserBellSeen, browserFirstVisit, browserSeenRounds } from './seen';
import { createRontenStore, startAgentPolling, startPolling } from './store';
import { browserThemeMemory } from './theme';
import './styles/app.css';

async function loadBoot(): Promise<BootRead> {
  const read = readBoot(document);
  // 開発（vite の dev）だけ：置換されていない雛形は、見本の view（test/web/sample.ts。vite.config.ts の alias）で見る。
  // 本番のビルドでは、この枝ごと消える（静的な import にすると、見本が本番の雛形に入るので、この枝の中で読む）
  if (read.kind === 'placeholder' && import.meta.env.DEV) {
    const sample = await import('ronten-dev-sample');
    const view = viewSchema.safeParse(sample.sampleView('static'));
    return view.success
      ? { kind: 'ok', boot: { mode: 'static', view: view.data, materialTexts: sample.SAMPLE_MATERIAL_TEXTS } }
      : read;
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
  const { mode, view, materialTexts } = read.boot;
  const api = mode === 'static' ? null : createHttpApi(mode);
  // 知らせは live だけ（見るだけの画面は、AI が答えることが無い）。AI が答えた通知を押したら、そのスレッド・論点か きょう を開く。
  // AI が止まった（応答なし・接続が切れた）ことは、画面の下の帯でも知らせる（開いている画面はそのまま）
  const notifier =
    mode === 'live'
      ? createNotifier({
          settings: () => store.getState().notify,
          open: ({ issue, thread }) => {
            const s = store.getState();
            const t = s.view?.threads.find((x) => x.id === thread);
            const found = s.view?.issues.find((i) => i.id === issue);
            if (t) s.openThread(t.id);
            else if (found) s.openIssue(found.id);
            else s.go('home');
          },
          stopped: (body) => store.getState().setStopped(body),
        })
      : null;
  const store = createRontenStore({
    mode,
    view,
    api,
    ...(mode === 'live' ? { agentApi: createAgentApi() } : {}),
    ...(materialTexts ? { materialTexts } : {}),
    seen: browserSeenRounds(),
    bellSeen: browserBellSeen(),
    themeMemory: browserThemeMemory(),
    densityMemory: browserDensityMemory(),
    layoutMemory: browserLayoutMemory(),
    resume: browserResumeMemory(),
    ...(mode === 'static' ? {} : { firstVisit: browserFirstVisit() }),
    ...(notifier ? { notifyMemory: browserNotifyMemory(), onView: notifier.heard } : {}),
  });
  startRouting(store);
  if (api) {
    if (!view) await store.getState().refresh();
    // 知らせがオンなら、画面が隠れていても読み直す（AI が答えたことに気づけるように。ホストは知らせが無いので、隠れている間は読まない）
    startPolling(store, mode === 'host' ? 15000 : 3000, () => {
      const { sound, popup } = store.getState().notify;
      return sound || popup;
    });
  }
  if (mode === 'live') {
    // 許可の確認・止まったことは、ほかのタブを見ていても気づけるように
    store.subscribe((s, p) => {
      const status = s.agent?.status;
      if (status === p.agent?.status || (status !== 'asking' && status !== 'failed')) return;
      notifier?.attention(s.view?.project || 'ronten', agentText(s.agent));
    });
    startAgentPolling(store);
  }
  // 図・数式の chunk（assets/）は、サーバーが配る live・host の画面（と開発）だけで読む。build の単体 HTML は、図はコード・数式は文字のまま
  root.render(
    <StoreProvider store={store} notifier={notifier} chunks={mode !== 'static' || import.meta.env.DEV}>
      <App />
    </StoreProvider>,
  );
}
void boot();
