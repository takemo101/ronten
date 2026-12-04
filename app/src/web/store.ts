// 画面の状態（Zustand）。view はサーバー（か埋め込み）の値をそのまま持ち、開いている画面・論点・絞り込みなどの画面の状態は、view の入れ替えで壊さない。
// 公開するのは意図を表す操作（開く・絞る・色を選ぶ・op を送る）。AI へ渡すのはエージェントの pull（画面は受信箱に積むだけ。判断 16）。
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { HumanOp, View } from '../shared/model';
import type { Reply, RontenApi } from './api';
import { type KnowledgeFilter, NO_KNOWLEDGE_FILTER, NO_ROOM_FILTER, type RoomFilter, sameTag } from './derive';
import type { KnowledgeView, KnowledgeViewMemory, LayoutMemory, SideLayout } from './layout';
import type { ResumeMemory } from './resume';
import type { FirstVisit, SeenRounds } from './seen';
import type { Theme, ThemeMemory } from './theme';

export type Page = 'home' | 'issues' | 'knowledge' | 'rules';
const PAGES: readonly Page[] = ['home', 'issues', 'knowledge', 'rules'];

/** 論点の画面で開いているもの：論点の ID か、未分類の確認事項 */
export type Opened = { readonly kind: 'issue'; readonly id: string } | { readonly kind: 'unassigned' };

/** 受信箱が AI に渡って、AI の応答を待っている（往復の番号は、渡したときの最後の往復） */
export interface Thinking {
  readonly after: number;
  readonly since: number;
}

/** AI の応答を待つ長さの上限（これを過ぎたら「考えています」を出さない。AI が途中で止まったときに出しっぱなしにしない） */
const THINKING_LIMIT_MS = 10 * 60 * 1000;

export interface RontenState {
  readonly mode: 'static' | 'live';
  readonly view: View | null;
  readonly page: Page;
  readonly opened: Opened | null;
  /** 狭い画面で、論点の一覧とルームのどちらを見せるか */
  readonly pane: 'list' | 'detail';
  /** ルームの一覧を文字で探す */
  readonly query: string;
  /** ルームの一覧の絞り込み（覚えない。ルームを開いて戻っても残す） */
  readonly roomFilter: RoomFilter;
  /** 絞り込みの欄を開いているか */
  readonly filterOpen: boolean;
  readonly knowledge: KnowledgeFilter;
  /** 決まったことの見せ方（一覧か図か）。覚える */
  readonly knowledgeView: KnowledgeView;
  /** 図から論点・タグへ飛んだ（ブラウザの戻るで、図へ戻す） */
  readonly fromMap: boolean;
  /** ルームで、この質問（K-…）のやり取りだけに絞る。null は全部 */
  readonly thread: string | null;
  /** 色のモード（ライト・ダーク・システム） */
  readonly theme: Theme;
  /** 論点の画面の一覧の幅（px。null は既定）と、畳んだか（広い画面だけ） */
  readonly side: SideLayout;
  /** 前に開いたときの最後の往復の番号（これより新しい変化に印）。覚えていなければ null（印を出さない） */
  readonly since: number | null;
  /** 「はじめに」のカードを出すか（初めて開いたときだけ） */
  readonly intro: boolean;
  /** 受信箱が AI に渡り、AI の応答を待っている */
  readonly thinking: Thinking | null;
  readonly error: { readonly text: string; readonly from: 'poll' | 'op' } | null;
  /** 送っている op の数 */
  readonly pending: number;
  /** 押したあと少しのあいだ出す「元に戻す」（送り済みにした など。確認のダイアログの代わり） */
  readonly undo: { readonly text: string; readonly ops: readonly HumanOp[] } | null;
  /** 吹き出しの「返事を書く」から開く入力欄の返事先（その論点の入力欄が受け取ったら消す） */
  readonly replyTo: ReplyTo | null;

  setReplyTo(replyTo: ReplyTo | null): void;
  /** 論点の書きかけ（入力欄）。覚えたもの（無ければ空） */
  draftOf(issue: string): string;
  /** 書きかけを覚える（空で消す。送ったら空にする） */
  setDraft(issue: string, text: string): void;
  /** ルームの読んでいた位置。末尾にいた・初めてなら null */
  scrollOf(issue: string): number | null;
  setScroll(issue: string, top: number | null): void;
  go(page: Page): void;
  /** 論点のルームを開く（item を渡すと、その質問のやり取りだけに絞って開く） */
  openIssue(id: string, item?: string | null): void;
  /** 図の点から飛ぶ：論点はそのルームを開き、タグはその札で絞った論点の一覧へ。ブラウザの戻るで図へ戻れる */
  leaveMap(to: MapTarget): void;
  /** ブラウザの戻る：図から飛んで来ていたら、図へ戻す */
  backToMap(): void;
  setKnowledgeView(view: KnowledgeView): void;
  openUnassigned(): void;
  back(): void;
  setQuery(query: string): void;
  setRoomFilter(patch: Partial<RoomFilter>): void;
  /** タグの条件を足す・外す */
  toggleRoomTag(tag: string): void;
  clearRoomFilter(): void;
  setFilterOpen(open: boolean): void;
  showThread(item: string | null): void;
  setTheme(theme: Theme): void;
  /** 一覧の幅を変える（null で既定に戻す）。覚える */
  setSideWidth(width: number | null): void;
  /** 一覧を畳む・出す。覚える */
  toggleSide(): void;
  setKnowledge(patch: Partial<KnowledgeFilter>): void;
  toggleKnowledgeTag(tag: string): void;
  closeIntro(): void;
  clearError(): void;
  /** サーバーから読み直す（op を送っている間は、読まない） */
  refresh(): Promise<void>;
  /** op を送って、返った view で描き直す。成功したら true */
  run(op: HumanOp): Promise<boolean>;
  /** op を順に送る（失敗したら、そこで止める）。全部できたら true */
  runAll(ops: readonly HumanOp[]): Promise<boolean>;
  /** 「元に戻す」を出す（text は何をしたか、ops は戻す op） */
  offerUndo(text: string, ops: readonly HumanOp[]): void;
  /** 「元に戻す」を押した：戻す op を送る */
  runUndo(): Promise<void>;
  dropUndo(): void;
}

export type RontenStore = StoreApi<RontenState>;

/** 図の点から飛ぶ先：論点（そのルーム）かタグ（その札で絞った論点の一覧） */
export type MapTarget =
  | { readonly kind: 'issue'; readonly id: string }
  | { readonly kind: 'tag'; readonly name: string };

/** 入力欄の返事先を、吹き出しから決める（その論点の、送った文か単独の質問） */
export interface ReplyTo {
  readonly issue: string;
  readonly id: string;
}

const toggle = (tags: readonly string[], tag: string): string[] =>
  tags.some((t) => sameTag(t, tag)) ? tags.filter((t) => !sameTag(t, tag)) : [...tags, tag];

/**
 * AI の応答を待っているかを、前と今の view から求める。
 * 受信箱が空になった（AI が pull した）ら待ち始め、AI の往復が届くか、AI がまた待ち始めた（ai.live）ら終わる。
 */
export function nextThinking(prev: View | null, next: View, current: Thinking | null, now: number): Thinking | null {
  if (prev && prev.inbox.count > 0 && next.inbox.count === 0) return { after: next.recent[0]?.n ?? 0, since: now };
  if (!current) return null;
  const answered = next.recent.some((r) => r.by === 'ai' && r.n > current.after);
  if (answered || next.ai.live || now - current.since > THINKING_LIMIT_MS) return null;
  return current;
}

export function createRontenStore(options: {
  readonly mode: 'static' | 'live';
  readonly view: View | null;
  readonly api: RontenApi | null;
  /** 前に開いた往復を覚える先（省くと覚えない・印を出さない） */
  readonly seen?: SeenRounds;
  /** 初めて開いたかを覚える先（省くと「はじめに」を出さない） */
  readonly firstVisit?: FirstVisit;
  /** 色のモードを覚える先（省くと覚えない。システムに従う） */
  readonly themeMemory?: ThemeMemory;
  /** 論点の画面の並びを覚える先（省くと覚えない。既定の幅） */
  readonly layoutMemory?: LayoutMemory;
  /** 決まったことの見せ方を覚える先（省くと覚えない。一覧） */
  readonly knowledgeViewMemory?: KnowledgeViewMemory;
  /** 最後に開いていた所・ルームの読んでいた位置・書きかけを覚える先（省くと、開き直したら いま から） */
  readonly resume?: ResumeMemory;
  /** 時刻（テストで差し替える） */
  readonly now?: () => number;
}): RontenStore {
  const { api, seen, firstVisit, themeMemory, layoutMemory, knowledgeViewMemory, resume } = options;
  const now = options.now ?? Date.now;
  // 応答の順序：新しく始めた呼び出しの結果だけを使う（遅れて届いた古い state で、op の結果を戻さない）
  let issued = 0;
  let applied = 0;
  // 前に開いた往復は、最初の view を読んだときに 1 度だけ思い出す。覚えるのは、見た最後の往復
  let recalled = false;
  let remembered: number | null = null;
  // 論点ごとの書きかけと読んでいた位置（描き直しに使わない値なので、状態に入れない）。覚える先があれば、そこにも
  const drafts = new Map<string, string>();
  const scrolls = new Map<string, number | null>();

  /** 最後に開いていた所へ戻す（いまのページなら いま のまま。論点が無くなっていたら一覧） */
  const restore = (view: View): Partial<RontenState> => {
    const place = resume?.recallPlace(view.project);
    const page = PAGES.find((p) => p === place?.page);
    if (!place || !page) return {};
    if (page !== 'issues') return { page };
    const opened: Opened | null =
      place.opened === 'unassigned'
        ? { kind: 'unassigned' }
        : place.opened && view.issues.some((i) => i.id === place.opened)
          ? { kind: 'issue', id: place.opened }
          : null;
    return { page: 'issues', opened, pane: opened ? 'detail' : 'list' };
  };

  /** 最初の view で、前に開いた往復を思い出し、今の最後の往復を覚える。思い出した番号を返す（2 度目からは undefined） */
  const notice = (view: View): number | null | undefined => {
    if (!seen) return undefined;
    const first = !recalled;
    const since = first ? seen.recall(view.project) : undefined;
    recalled = true;
    const latest = view.recent[0]?.n;
    if (latest !== undefined && latest !== remembered) {
      seen.remember(view.project, latest);
      remembered = latest;
    }
    return first ? (since ?? null) : undefined;
  };

  const store = createStore<RontenState>()((set, get) => {
    const accept = (seq: number, reply: Reply, from: 'poll' | 'op'): boolean => {
      if (!reply.ok) {
        set({ error: { text: reply.error, from } });
        return false;
      }
      if (seq < applied) return true;
      applied = seq;
      const { error, view: prev, thinking } = get();
      const since = notice(reply.view);
      set({
        view: reply.view,
        thinking: nextThinking(prev, reply.view, thinking, now()),
        error: from === 'op' || error?.from === 'poll' ? null : error,
        ...(since === undefined ? {} : { since }),
        // 起動データに view が無かった（live で読み直した）ときは、最初の view で戻す
        ...(prev === null ? restore(reply.view) : {}),
      });
      return true;
    };

    const since = options.view ? notice(options.view) : undefined;
    return {
      mode: options.mode,
      view: options.view,
      page: 'home',
      opened: null,
      pane: 'list',
      query: '',
      roomFilter: NO_ROOM_FILTER,
      filterOpen: false,
      knowledge: NO_KNOWLEDGE_FILTER,
      knowledgeView: knowledgeViewMemory?.recall() ?? 'list',
      fromMap: false,
      thread: null,
      theme: themeMemory?.recall() ?? 'system',
      side: layoutMemory?.recall() ?? { width: null, hidden: false },
      since: since ?? null,
      intro: firstVisit ? firstVisit.isFirst() : false,
      thinking: null,
      error: null,
      pending: 0,
      undo: null,
      replyTo: null,
      ...(options.view ? restore(options.view) : {}),

      setReplyTo: (replyTo) => set({ replyTo }),
      draftOf: (issue) => {
        const project = get().view?.project;
        return drafts.get(issue) ?? (project && resume ? resume.recallDraft(project, issue) : '');
      },
      setDraft: (issue, text) => {
        drafts.set(issue, text);
        const project = get().view?.project;
        if (project) resume?.rememberDraft(project, issue, text);
      },
      scrollOf: (issue) => {
        const project = get().view?.project;
        if (scrolls.has(issue)) return scrolls.get(issue) ?? null;
        return project && resume ? resume.recallScroll(project, issue) : null;
      },
      setScroll: (issue, top) => {
        scrolls.set(issue, top);
        const project = get().view?.project;
        if (project) resume?.rememberScroll(project, issue, top);
      },

      go: (page) => set({ page, pane: 'list', fromMap: false }),
      leaveMap: (to) =>
        set(
          to.kind === 'issue'
            ? { page: 'issues', opened: { kind: 'issue', id: to.id }, pane: 'detail', thread: null, fromMap: true }
            : {
                page: 'issues',
                pane: 'list',
                query: '',
                roomFilter: { ...NO_ROOM_FILTER, tags: [to.name] },
                filterOpen: true,
                fromMap: true,
              },
        ),
      backToMap: () => {
        if (get().fromMap) set({ page: 'knowledge', pane: 'list', fromMap: false });
      },
      setKnowledgeView: (knowledgeView) => {
        knowledgeViewMemory?.remember(knowledgeView);
        set({ knowledgeView });
      },
      openIssue: (id, item = null) =>
        set({ page: 'issues', opened: { kind: 'issue', id }, pane: 'detail', thread: item }),
      openUnassigned: () => set({ page: 'issues', opened: { kind: 'unassigned' }, pane: 'detail', thread: null }),
      back: () => set({ pane: 'list' }),
      setQuery: (query) => set({ query }),
      setRoomFilter: (patch) => set((s) => ({ roomFilter: { ...s.roomFilter, ...patch } })),
      toggleRoomTag: (tag) => set((s) => ({ roomFilter: { ...s.roomFilter, tags: toggle(s.roomFilter.tags, tag) } })),
      clearRoomFilter: () => set({ roomFilter: NO_ROOM_FILTER }),
      setFilterOpen: (filterOpen) => set({ filterOpen }),
      showThread: (thread) => set({ thread }),
      setTheme: (theme) => {
        themeMemory?.remember(theme);
        set({ theme });
      },
      setSideWidth: (width) => {
        const side = { ...get().side, width };
        layoutMemory?.remember(side);
        set({ side });
      },
      toggleSide: () => {
        const side = { ...get().side, hidden: !get().side.hidden };
        layoutMemory?.remember(side);
        set({ side });
      },
      setKnowledge: (patch) => set((s) => ({ knowledge: { ...s.knowledge, ...patch } })),
      toggleKnowledgeTag: (tag) => set((s) => ({ knowledge: { ...s.knowledge, tags: toggle(s.knowledge.tags, tag) } })),
      closeIntro: () => {
        firstVisit?.markSeen();
        set({ intro: false });
      },
      clearError: () => set({ error: null }),
      offerUndo: (text, ops) => set({ undo: { text, ops } }),
      runUndo: async () => {
        const undo = get().undo;
        set({ undo: null });
        if (undo) await get().runAll(undo.ops);
      },
      dropUndo: () => set({ undo: null }),

      refresh: async () => {
        if (!api || get().pending > 0) return;
        const seq = ++issued;
        const reply = await api.state();
        if (get().pending > 0) return; // 読んでいる間に op を送った：その結果を待つ
        accept(seq, reply, 'poll');
      },
      run: async (op) => {
        if (!api) return false;
        const seq = ++issued;
        set((s) => ({ pending: s.pending + 1 }));
        try {
          return accept(seq, await api.op(op), 'op');
        } finally {
          set((s) => ({ pending: s.pending - 1 }));
        }
      },
      runAll: async (ops) => {
        for (const op of ops) if (!(await get().run(op))) return false;
        return true;
      },
    };
  });
  // 最後に開いていた所を覚える（ページ・開いている論点が変わったとき）
  if (resume) {
    store.subscribe((s, p) => {
      if (!s.view || (s.page === p.page && s.opened === p.opened)) return;
      const opened = s.opened === null ? null : s.opened.kind === 'issue' ? s.opened.id : 'unassigned';
      resume.rememberPlace(s.view.project, { page: s.page, opened: s.page === 'issues' ? opened : null });
    });
  }
  return store;
}

/** live のとき、3 秒ごとに読み直す。止める関数を返す */
export function startPolling(store: RontenStore, everyMs = 3000): () => void {
  const timer = setInterval(() => {
    if (document.visibilityState !== 'hidden') void store.getState().refresh();
  }, everyMs);
  return () => clearInterval(timer);
}
