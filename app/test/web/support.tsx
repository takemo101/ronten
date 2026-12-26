// 画面のテストの道具：jsdom に無いブラウザの機能・偽のサーバー・覚える先（メモリの上）・画面の組み立て。見本の view は sample.ts。
import { render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import type { HumanOp, View } from '../../src/shared/model';
import { App } from '../../src/web/App';
import type { ViewChange } from '../../src/web/aiNotice';
import type { AgentApi, Reply, RontenApi, TextReply } from '../../src/web/api';
import { StoreProvider } from '../../src/web/context';
import type { DensityMemory } from '../../src/web/density';
import { DEFAULT_LAYOUT, type Layout, type LayoutMemory } from '../../src/web/layout';
import type { Notifier, NotifyMemory } from '../../src/web/notify';
import type { Place, ResumeMemory } from '../../src/web/resume';
import type { BellMark, BellSeen, FirstVisit, SeenRounds } from '../../src/web/seen';
import { createRontenStore, type RontenStore } from '../../src/web/store';
import type { ThemeMemory } from '../../src/web/theme';
import { SAMPLE_MATERIAL_TEXTS } from './sample';

/** jsdom に無い、ブラウザの機能を補う（ダイアログ・スクロール・OS の色の設定・指の捕まえ）。クリップボードは user-event の setup が用意する */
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
  /** 資料の本文（GET /api/material/:id が返す。無い ID は 404 の失敗） */
  materialTexts: Record<string, string>;
}

/** op を受けると、受信箱に積む（中身は変えない。画面がどの op を送ったかを確かめる） */
export function fakeServer(initial: View): FakeServer {
  const server: FakeServer = {
    ops: [],
    view: initial,
    failNext: null,
    materialTexts: { ...SAMPLE_MATERIAL_TEXTS },
    api: {
      state: vi.fn(async (): Promise<Reply> => ({ ok: true, view: server.view })),
      op: vi.fn(async (op: HumanOp): Promise<Reply> => {
        if (server.failNext) {
          const error = server.failNext;
          server.failNext = null;
          return { ok: false, error };
        }
        server.ops.push(op);
        const { inbox } = server.view;
        server.view = {
          ...server.view,
          inbox: { count: inbox.count + 1, changes: [...inbox.changes, `${op.op} を受けた`], issues: inbox.issues },
        };
        return { ok: true, view: server.view };
      }),
      material: vi.fn(async (id): Promise<TextReply> => {
        const text = server.materialTexts[id];
        return text === undefined ? { ok: false, error: '資料が見つかりません（404）' } : { ok: true, text };
      }),
    },
  };
  return server;
}

/** 前に開いた往復を覚える先（メモリの上） */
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

/** ベルの既読を覚える先（メモリの上） */
export function memoryBell(initial: BellMark | null = null): BellSeen & { mark: BellMark | null } {
  const memory = {
    mark: initial,
    recall: () => memory.mark,
    remember: (_project: string, mark: BellMark) => {
      memory.mark = mark;
    },
  };
  return memory;
}

/** 覚える先（メモリの上）の「一覧の並び」 */
export function memoryLayout(initial: Partial<Layout> = {}): LayoutMemory & { saved: Layout } {
  const memory = {
    saved: { ...DEFAULT_LAYOUT, ...initial },
    recall: () => memory.saved,
    remember: (layout: Layout) => {
      memory.saved = layout;
    },
  };
  return memory;
}

/** 最後に開いていた所・書きかけを覚える先（メモリの上。案件は 1 つとして扱う） */
export function memoryResume(): ResumeMemory & { place: Place | null; readonly drafts: Map<string, string> } {
  const memory = {
    place: null as Place | null,
    drafts: new Map<string, string>(),
    recallPlace: () => memory.place,
    rememberPlace: (_project: string, place: Place) => {
      memory.place = place;
    },
    recallDraft: (_project: string, key: string) => memory.drafts.get(key) ?? '',
    rememberDraft: (_project: string, key: string, text: string) => {
      if (text === '') memory.drafts.delete(key);
      else memory.drafts.set(key, text);
    },
  };
  return memory;
}

export function renderApp(options: {
  view: View;
  server?: FakeServer;
  seen?: SeenRounds;
  bellSeen?: BellSeen;
  firstVisit?: FirstVisit;
  themeMemory?: ThemeMemory;
  densityMemory?: DensityMemory;
  layoutMemory?: LayoutMemory;
  resume?: ResumeMemory;
  notifier?: Notifier;
  /** 画面から動かすエージェント（省くと無い） */
  agentApi?: AgentApi;
  notifyMemory?: NotifyMemory;
  onView?: (change: ViewChange) => void;
  /** static の起動データの資料の本文 */
  materialTexts?: Readonly<Record<string, string>>;
  /** 図・数式の chunk を読むか（既定は読まない：図はコード・数式は文字のまま） */
  chunks?: boolean;
}): { store: RontenStore; unmount: () => void } {
  const store = createRontenStore({
    mode: options.view.mode,
    view: options.view,
    api: options.server?.api ?? null,
    ...(options.agentApi ? { agentApi: options.agentApi } : {}),
    ...(options.seen ? { seen: options.seen } : {}),
    ...(options.bellSeen ? { bellSeen: options.bellSeen } : {}),
    ...(options.firstVisit ? { firstVisit: options.firstVisit } : {}),
    ...(options.themeMemory ? { themeMemory: options.themeMemory } : {}),
    ...(options.densityMemory ? { densityMemory: options.densityMemory } : {}),
    ...(options.layoutMemory ? { layoutMemory: options.layoutMemory } : {}),
    ...(options.resume ? { resume: options.resume } : {}),
    ...(options.notifyMemory ? { notifyMemory: options.notifyMemory } : {}),
    ...(options.onView ? { onView: options.onView } : {}),
    ...(options.materialTexts ? { materialTexts: options.materialTexts } : {}),
  });
  const { unmount } = render(
    <StoreProvider store={store} notifier={options.notifier ?? null} chunks={options.chunks ?? false}>
      <App />
    </StoreProvider>,
  );
  return { store, unmount };
}

/** 確かめのダイアログ（store.ask）に答える：title のダイアログで、button（進める言葉か「やめる」）を押す。理由があれば書く */
export async function answerAsk(
  user: { click(el: Element): Promise<void>; type(el: Element, text: string): Promise<void> },
  title: string,
  button: string,
  reason?: string,
): Promise<HTMLElement> {
  const ask = screen.getByRole('dialog', { name: title });
  if (reason !== undefined) await user.type(within(ask).getByRole('textbox'), reason);
  await user.click(within(ask).getByRole('button', { name: button }));
  return ask;
}
