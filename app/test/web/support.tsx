// 画面のテストの道具：見本の view・jsdom に無いブラウザの機能・偽のサーバー・画面の組み立て。
import { render } from '@testing-library/react';
import { vi } from 'vitest';
import { factId, idNumber, intakeId } from '../../src/shared/ids';
import type { HumanOp, View, ViewFact } from '../../src/shared/model';
import { App } from '../../src/web/App';
import type { Reply, RontenApi } from '../../src/web/api';
import { StoreProvider } from '../../src/web/context';
import type { LayoutMemory } from '../../src/web/layout';
import type { Notifier, NotifyMemory, ViewChange } from '../../src/web/notify';
import type { Place, ResumeMemory } from '../../src/web/resume';
import type { FirstVisit, SeenRounds } from '../../src/web/seen';
import { createRontenStore, type RontenStore } from '../../src/web/store';
import type { Theme, ThemeMemory } from '../../src/web/theme';
import sample from '../fixtures/view-sample.json';

/** 見本の view（毎回、新しい複製）。形は fixture.test.ts が型と値で確かめている */
export function sampleView(mode: View['mode'] = 'live'): View {
  const view = structuredClone(sample) as unknown as View;
  return { ...view, mode };
}

/** jsdom に無い、ブラウザの機能を補う（ダイアログ・スクロール・OS の色の設定）。クリップボードは user-event の setup が用意する */
export function installBrowserFakes(): void {
  const dialog = HTMLDialogElement.prototype;
  dialog.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  dialog.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn() as unknown as Element['scrollTo'];
  // jsdom にない指の捕まえ（つまみのドラッグ）
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  // OS は明るい設定
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(() => false),
  })) as unknown as typeof window.matchMedia;
}

export interface FakeServer {
  readonly api: RontenApi;
  /** 送られた op（順に） */
  readonly ops: HumanOp[];
  /** サーバーの今の view（state・op が返す）。テストが書き換えられる */
  view: View;
  /** 次の op を失敗させる */
  failNext: string | null;
  /** `/api/report` が返す現状のまとめ */
  report: string;
}

/** op を受けると、受信箱に積む（中身は変えない。画面がどの op を送ったかを確かめる） */
export function fakeServer(initial: View): FakeServer {
  const server: FakeServer = {
    ops: [],
    view: initial,
    failNext: null,
    report: '# 見本 現状のまとめ\n\n## 決まったこと\n',
    api: {
      state: vi.fn(async (): Promise<Reply> => ({ ok: true, view: server.view })),
      report: vi.fn(async () => ({ ok: true as const, text: server.report })),
      op: vi.fn(async (op: HumanOp): Promise<Reply> => {
        if (server.failNext) {
          const error = server.failNext;
          server.failNext = null;
          return { ok: false, error };
        }
        server.ops.push(op);
        const { inbox } = server.view;
        const issue = 'issue' in op && typeof op.issue === 'string' ? op.issue : null;
        // 返事を貼る op は、取り込みを 1 つ増やす（5 秒の「元に戻す」が、前後の view の差から貼った返事を取る）
        const pasted =
          op.op === 'write_reply' || op.op === 'reply_letter'
            ? [
                {
                  id: intakeId(server.view.intakes.length + 1),
                  label: '',
                  text: op.text,
                  at: '2026-12-01T00:00:00Z',
                  read: false,
                  letter: op.op === 'reply_letter' ? op.letter : null,
                  withdrawn: null,
                },
              ]
            : [];
        // 決まりを書く op は、有効な決まりを 1 つ増やす（書いたあと、その行へ移って光らせる）。番号は今ある最大の次
        const written: ViewFact[] =
          op.op === 'add_fact'
            ? [
                {
                  id: factId(Math.max(0, ...server.view.facts.map((f) => idNumber(f.id))) + 1),
                  text: op.text,
                  ext: null,
                  kind: op.kind ?? server.view.factKinds[0] ?? '',
                  agreedWith: op.agreedWith ?? null,
                  agreedAt: op.agreedAt ?? null,
                  issue: null,
                  movedFrom: [],
                  tags: [],
                  evidence: [],
                  supersedes: [],
                  status: 'active',
                  by: 'human',
                  reason: null,
                  created: '2026-12-01T00:00:00Z',
                  updated: '2026-12-01T00:00:00Z',
                  decidedAt: '2026-12-01T00:00:00Z',
                  state: 'active',
                  supersededBy: null,
                  reviewIn: null,
                },
              ]
            : [];
        server.view = {
          ...server.view,
          intakes: [...server.view.intakes, ...pasted],
          facts: [...server.view.facts, ...written],
          inbox: {
            count: inbox.count + 1,
            changes: [...inbox.changes, `${op.op} を受けた`],
            issues: issue === null || inbox.issues.includes(issue) ? inbox.issues : [...inbox.issues, issue],
          },
        };
        return { ok: true, view: server.view };
      }),
    },
  };
  return server;
}

/** 前に開いた往復を覚える先（メモリの上）。recall は、覚えている番号を返す */
export function memorySeen(
  project: string,
  round: number | null,
): SeenRounds & { readonly saved: Map<string, number> } {
  const saved = new Map<string, number>();
  if (round !== null) saved.set(project, round);
  return {
    saved,
    recall: (p) => saved.get(p) ?? null,
    remember: (p, n) => {
      saved.set(p, n);
    },
  };
}

/** 初めて開いたかを覚える先（メモリの上） */
export function memoryFirstVisit(first: boolean): FirstVisit & { seen: boolean } {
  const memory = {
    seen: !first,
    isFirst: () => !memory.seen,
    markSeen: () => {
      memory.seen = true;
    },
  };
  return memory;
}

/** 色のモードを覚える先（メモリの上） */
export function memoryTheme(initial: Theme | null): ThemeMemory & { saved: Theme | null } {
  const memory = {
    saved: initial,
    recall: () => memory.saved,
    remember: (theme: Theme) => {
      memory.saved = theme;
    },
  };
  return memory;
}

/** 最後に開いていた所・書きかけ・読んでいた位置を覚える先（メモリの上。案件は 1 つとして扱う） */
export function memoryResume(): ResumeMemory & {
  place: Place | null;
  readonly drafts: Map<string, string>;
  readonly scrolls: Map<string, number>;
} {
  const memory = {
    place: null as Place | null,
    drafts: new Map<string, string>(),
    scrolls: new Map<string, number>(),
    recallPlace: () => memory.place,
    rememberPlace: (_project: string, place: Place) => {
      memory.place = place;
    },
    recallDraft: (_project: string, issue: string) => memory.drafts.get(issue) ?? '',
    rememberDraft: (_project: string, issue: string, text: string) => {
      if (text === '') memory.drafts.delete(issue);
      else memory.drafts.set(issue, text);
    },
    recallScroll: (_project: string, issue: string) => memory.scrolls.get(issue) ?? null,
    rememberScroll: (_project: string, issue: string, top: number | null) => {
      if (top === null) memory.scrolls.delete(issue);
      else memory.scrolls.set(issue, top);
    },
  };
  return memory;
}

export function renderApp(options: {
  view: View;
  server?: FakeServer;
  seen?: SeenRounds;
  firstVisit?: FirstVisit;
  themeMemory?: ThemeMemory;
  layoutMemory?: LayoutMemory;
  resume?: ResumeMemory;
  notifier?: Notifier;
  notifyMemory?: NotifyMemory;
  onView?: (change: ViewChange) => void;
}): {
  store: RontenStore;
  unmount: () => void;
} {
  const store = createRontenStore({
    mode: options.view.mode,
    view: options.view,
    api: options.server?.api ?? null,
    ...(options.seen ? { seen: options.seen } : {}),
    ...(options.firstVisit ? { firstVisit: options.firstVisit } : {}),
    ...(options.themeMemory ? { themeMemory: options.themeMemory } : {}),
    ...(options.layoutMemory ? { layoutMemory: options.layoutMemory } : {}),
    ...(options.resume ? { resume: options.resume } : {}),
    ...(options.notifyMemory ? { notifyMemory: options.notifyMemory } : {}),
    ...(options.onView ? { onView: options.onView } : {}),
  });
  const { unmount } = render(
    <StoreProvider store={store} notifier={options.notifier ?? null}>
      <App />
    </StoreProvider>,
  );
  return { store, unmount };
}
