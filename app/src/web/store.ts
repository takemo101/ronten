// 画面の状態（Zustand）。view はサーバー（か埋め込み）の値をそのまま持ち、開いている画面・論点・絞り込みなどの画面の状態は、view の入れ替えで壊さない。
// 公開するのは意図を表す操作（開く・絞る・色を選ぶ・op を送る）。AI へ渡すのはエージェントの pull（画面は受信箱に積むだけ。判断 16）。
import { createStore, type StoreApi } from 'zustand/vanilla';
import { clip } from '../shared/labels';
import type { HumanOp, View } from '../shared/model';
import type { Reply, RontenApi } from './api';
import { type KnowledgeFilter, NO_KNOWLEDGE_FILTER } from './knowledge';
import type {
  IssuesView,
  IssuesViewMemory,
  KnowledgeView,
  KnowledgeViewMemory,
  LayoutMemory,
  SideLayout,
} from './layout';
import { NOTIFY_OFF, type NotifyMemory, type NotifySettings, type ViewChange } from './notify';
import type { ResumeMemory } from './resume';
import { NO_ROOM_FILTER, type RoomFilter } from './rooms';
import type { FirstVisit, SeenRounds } from './seen';
import { sameTag } from './tags';
import type { Theme, ThemeMemory } from './theme';

export type Page = 'home' | 'issues' | 'knowledge' | 'rules';
const PAGES: readonly Page[] = ['home', 'issues', 'knowledge', 'rules'];

/** 論点の画面で開いているもの：論点の ID か、未分類の確認事項 */
export type Opened = { readonly kind: 'issue'; readonly id: string } | { readonly kind: 'unassigned' };

/** 受信箱が AI に渡って、AI の応答を待っている（往復の番号は、渡したときの最後の往復） */
export interface Thinking {
  readonly after: number;
  readonly since: number;
  /** AI に渡した受信箱の op が触った論点（この論点だけ「AI が作業中」にする） */
  readonly issues: readonly string[];
  /** 渡してから `THINKING_STALL_MS` のあいだ応答が無い（止まっているかもしれない：「考え中」をやめ、『続けて』を促す） */
  readonly stalled: boolean;
}

/**
 * AI の応答を待つ長さ（これを過ぎたら「考え中」「AI が作業中」をやめて「応答なし」にする）。AI は受け取ったあと、ふつうは 1〜2 分で
 * 最初の op を返すか、また画面を待つ。止まったまま「考え中」を出し続けると、利用者が待ち続けてしまう
 */
export const THINKING_STALL_MS = 2 * 60 * 1000;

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
  /** 論点の見せ方（一覧とルームか、ボードか）。覚える */
  readonly issuesView: IssuesView;
  /** 図から論点・タグへ飛んだ（ブラウザの戻るで、図へ戻す） */
  readonly fromMap: boolean;
  /** ルームをほかの画面（いま・決まったこと）から開いたとき、その画面（狭い幅のルームの ← で、そこへ戻す） */
  readonly cameFrom: Page | null;
  /** ルームで開いている質問のスレッド（K-…）。null は全部閉じている */
  readonly thread: string | null;
  /** 色のモード（ライト・ダーク・システム） */
  readonly theme: Theme;
  /** 論点の画面の一覧の幅（px。null は既定）と、畳んだか（広い画面だけ）・AI に頼む欄の幅 */
  readonly side: SideLayout;
  /** AI が答えたときの知らせ方（音・通知）。このブラウザに覚える */
  readonly notify: NotifySettings;
  /** 「知らせを受け取る」の案内を出すか（閉じたら二度と出さない） */
  readonly notifyHint: boolean;
  /** 前に開いたときの最後の往復の番号（これより新しい変化に印）。覚えていなければ null（印を出さない） */
  readonly since: number | null;
  /** 「はじめに」のカードを出すか（初めて開いたときだけ） */
  readonly intro: boolean;
  /** 受信箱が AI に渡り、AI の応答を待っている */
  readonly thinking: Thinking | null;
  readonly error: { readonly text: string; readonly from: 'poll' | 'op' } | null;
  /** 画面のサーバーにつながらない（止まっている）。つながらない間は、決めるボタンを押せない */
  readonly offline: boolean;
  /** 送っている op の数 */
  readonly pending: number;
  /**
   * 押したあと少しのあいだ出す「元に戻す」（送り済みにした など。確認のダイアログの代わり）。`about` はどの操作か（論点の題・質問の頭）。
   * 新しい op を送ったら消す（前の操作の帯を、今の操作の帯と取り違えない）
   */
  readonly undo: { readonly text: string; readonly about: string | null; readonly ops: readonly HumanOp[] } | null;
  /**
   * AI が止まった（応答なし・接続が切れた）の画面の中の知らせ（その文）。消えるのは、AI がつながり直したとき（待機中・考え中）か × だけ。
   * 出し入れは知らせ（web/notify.ts）が決める
   */
  readonly stopped: string | null;
  /** AI に頼む欄：対象（この論点か全体・質問）と、狭い幅・ほかのページで開いているか */
  readonly ai: AiPanel;

  /** AI に頼む欄を開く（対象を決めて、入力にフォーカス）。ルームの広い幅では、欄は出したまま対象だけ変わる */
  openAi(target: { readonly all: boolean; readonly item?: string | null }): void;
  closeAi(): void;
  /** 論点のページの書きかけ（AI に頼む欄。論点ごと・全体は "all"）。覚えたもの（無ければ空） */
  draftOf(issue: string): string;
  /** 書きかけを覚える（空で消す。送ったら空にする） */
  setDraft(issue: string, text: string): void;
  /** ルームの読んでいた位置。末尾にいた・初めてなら null */
  scrollOf(issue: string): number | null;
  setScroll(issue: string, top: number | null): void;
  go(page: Page): void;
  /** 論点のルームを開く（item を渡すと、その質問のスレッドを開いて見せる） */
  openIssue(id: string, item?: string | null): void;
  /** 図の点から飛ぶ：論点はそのルームを開き、タグはその札で絞った論点の一覧へ。ブラウザの戻るで図へ戻れる */
  leaveMap(to: MapTarget): void;
  /** ブラウザの戻る：図から飛んで来ていたら、図へ戻す */
  backToMap(): void;
  setKnowledgeView(view: KnowledgeView): void;
  /** 論点の見せ方を変える（覚える）。開いているルームから切り替えたときも、選んだ見せ方（一覧・ボード）を出す */
  setIssuesView(view: IssuesView): void;
  openUnassigned(): void;
  /** 決まったことの一覧を、札「候補」で開く（いまの「ほかのやること」の論点なしの候補から） */
  openFacts(): void;
  /** 狭い幅のルームの ←：開いた所（いま・決まったこと）へ。論点の一覧から開いたなら一覧へ */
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
  /** ルームの右の AI に頼む欄の幅を変える（null で既定に戻す）。覚える */
  setAiWidth(width: number | null): void;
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
  /** 現状のまとめ（Markdown）を、いまサーバーから取る。失敗はほかの失敗と同じに出し、null */
  report(): Promise<string | null>;
  /** 知らせ方を変える。覚える */
  setNotify(patch: Partial<NotifySettings>): void;
  closeNotifyHint(): void;
  /** 「元に戻す」を出す（text は何をしたか、ops は戻す op、about はどの論点・質問か） */
  offerUndo(text: string, ops: readonly HumanOp[], about: string | null): void;
  /** 「元に戻す」を押した：戻す op を送る */
  runUndo(): Promise<void>;
  dropUndo(): void;
  /** AI が止まった知らせを出す・消す（null） */
  setStopped(text: string | null): void;
}

export type RontenStore = StoreApi<RontenState>;

/** 図の点から飛ぶ先：論点（そのルーム）かタグ（その札で絞った論点の一覧） */
export type MapTarget =
  | { readonly kind: 'issue'; readonly id: string }
  | { readonly kind: 'tag'; readonly name: string };

/** AI に頼む欄の対象と開き具合。`focus` は入力にフォーカスを移すたびに増やす */
export interface AiPanel {
  readonly open: boolean;
  readonly all: boolean;
  readonly item: string | null;
  readonly focus: number;
}

const toggle = (tags: readonly string[], tag: string): string[] =>
  tags.some((t) => sameTag(t, tag)) ? tags.filter((t) => !sameTag(t, tag)) : [...tags, tag];

/** ページを移ったら、AI に頼む欄の開き具合を閉じる（ほかのページで開いた全体の欄を、移った先に重ねたままにしない） */
const leaving = (s: RontenState, page: Page): Partial<RontenState> =>
  s.page === page ? {} : { ai: { ...s.ai, open: false } };

/**
 * AI の応答を待っているかを、前と今の view から求める。
 * 受信箱が空になった（AI が pull した）ら待ち始め、AI の往復が届くか、AI がまた待ち始めた（ai.live）ら終わる。
 */
export function nextThinking(prev: View | null, next: View, current: Thinking | null, now: number): Thinking | null {
  if (prev && prev.inbox.count > 0 && next.inbox.count === 0) {
    return { after: next.recent[0]?.n ?? 0, since: now, issues: prev.inbox.issues, stalled: false };
  }
  if (!current) return null;
  const answered = next.recent.some((r) => r.by === 'ai' && r.n > current.after);
  if (answered || next.ai.live) return null;
  if (!current.stalled && now - current.since > THINKING_STALL_MS) return { ...current, stalled: true };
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
  /** 論点の見せ方を覚える先（省くと覚えない。一覧） */
  readonly issuesViewMemory?: IssuesViewMemory;
  /** 最後に開いていた所・ルームの読んでいた位置・書きかけを覚える先（省くと、開き直したら いま から） */
  readonly resume?: ResumeMemory;
  /** 知らせ方を覚える先（省くと覚えない。どちらもオフ・案内も出さない） */
  readonly notifyMemory?: NotifyMemory;
  /** view が入れ替わるたびに呼ぶ（AI が答えたときの知らせ） */
  readonly onView?: (change: ViewChange) => void;
  /** 時刻（テストで差し替える） */
  readonly now?: () => number;
}): RontenStore {
  const {
    api,
    seen,
    firstVisit,
    themeMemory,
    layoutMemory,
    knowledgeViewMemory,
    issuesViewMemory,
    resume,
    notifyMemory,
  } = options;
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
        set({ error: { text: reply.error, from }, offline: reply.offline === true });
        return false;
      }
      if (seq < applied) return true;
      applied = seq;
      const { error, view: prev, thinking } = get();
      const since = notice(reply.view);
      const after = nextThinking(prev, reply.view, thinking, now());
      set({
        view: reply.view,
        offline: false,
        thinking: after,
        error: from === 'op' || error?.from === 'poll' ? null : error,
        ...(since === undefined ? {} : { since }),
        // 起動データに view が無かった（live で読み直した）ときは、最初の view で戻す
        ...(prev === null ? restore(reply.view) : {}),
      });
      options.onView?.({ prev, next: reply.view, before: thinking, after, own: from === 'op' });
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
      issuesView: issuesViewMemory?.recall() ?? 'list',
      fromMap: false,
      cameFrom: null,
      thread: null,
      theme: themeMemory?.recall() ?? 'system',
      side: layoutMemory?.recall() ?? { width: null, hidden: false, ai: null },
      notify: notifyMemory?.recall() ?? NOTIFY_OFF,
      notifyHint: notifyMemory ? !notifyMemory.hintSeen() : false,
      since: since ?? null,
      intro: firstVisit ? firstVisit.isFirst() : false,
      thinking: null,
      error: null,
      offline: false,
      pending: 0,
      undo: null,
      stopped: null,
      ai: { open: false, all: false, item: null, focus: 0 },
      ...(options.view ? restore(options.view) : {}),

      openAi: ({ all, item = null }) =>
        set((s) => ({
          ai: { open: true, all, item: all ? null : item, focus: s.ai.focus + 1 },
          // 狭い幅で一覧を見ているときも、欄はルームの中にあるので、ルームを出す（ボードを見ているときは、全体の欄を開く）
          pane: s.page === 'issues' && s.opened && s.issuesView === 'list' ? 'detail' : s.pane,
        })),
      closeAi: () => set((s) => ({ ai: { ...s.ai, open: false } })),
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

      go: (page) => set((s) => ({ page, pane: 'list', fromMap: false, cameFrom: null, ...leaving(s, page) })),
      leaveMap: (to) =>
        set((s) => ({
          ...leaving(s, 'issues'),
          ...(to.kind === 'issue'
            ? {
                page: 'issues',
                opened: { kind: 'issue', id: to.id },
                pane: 'detail',
                thread: null,
                fromMap: true,
                cameFrom: 'knowledge',
              }
            : {
                page: 'issues',
                pane: 'list',
                query: '',
                roomFilter: { ...NO_ROOM_FILTER, tags: [to.name] },
                filterOpen: true,
                fromMap: true,
              }),
        })),
      backToMap: () => {
        const s = get();
        if (s.fromMap) set({ page: 'knowledge', pane: 'list', fromMap: false, ...leaving(s, 'knowledge') });
      },
      setKnowledgeView: (knowledgeView) => {
        knowledgeViewMemory?.remember(knowledgeView);
        set({ knowledgeView });
      },
      setIssuesView: (issuesView) => {
        issuesViewMemory?.remember(issuesView);
        set({ issuesView, pane: 'list' });
      },
      openIssue: (id, item = null) =>
        set((s) => ({
          page: 'issues',
          opened: { kind: 'issue', id },
          pane: 'detail',
          thread: item,
          cameFrom: s.page === 'issues' ? s.cameFrom : s.page,
          // 別の論点を開いたら、AI に頼む欄の対象はその論点に戻す（ほかのページから来たら、開いていた欄は閉じる）
          ai: {
            ...(s.opened?.kind === 'issue' && s.opened.id === id ? s.ai : { ...s.ai, all: false, item: null }),
            open: s.page === 'issues' && s.ai.open,
          },
        })),
      openUnassigned: () =>
        set((s) => ({
          page: 'issues',
          opened: { kind: 'unassigned' },
          pane: 'detail',
          thread: null,
          cameFrom: s.page === 'issues' ? s.cameFrom : s.page,
          ...leaving(s, 'issues'),
        })),
      openFacts: () =>
        set((s) => ({
          page: 'knowledge',
          pane: 'list',
          fromMap: false,
          cameFrom: null,
          knowledgeView: 'list',
          knowledge: { ...NO_KNOWLEDGE_FILTER, show: 'proposed' },
          ...leaving(s, 'knowledge'),
        })),
      back: () =>
        set((s) =>
          s.cameFrom
            ? { page: s.cameFrom, pane: 'list', cameFrom: null, ...leaving(s, s.cameFrom) }
            : { pane: 'list', cameFrom: null },
        ),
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
      setNotify: (patch) => {
        const notify = { ...get().notify, ...patch };
        notifyMemory?.remember(notify);
        set({ notify });
      },
      closeNotifyHint: () => {
        notifyMemory?.markHintSeen();
        set({ notifyHint: false });
      },
      setSideWidth: (width) => {
        const side = { ...get().side, width };
        layoutMemory?.remember(side);
        set({ side });
      },
      setAiWidth: (ai) => {
        const side = { ...get().side, ai };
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
      offerUndo: (text, ops, about) => set({ undo: { text, about: about === null ? null : clip(about, 20), ops } }),
      runUndo: async () => {
        const undo = get().undo;
        set({ undo: null });
        if (undo) await get().runAll(undo.ops);
      },
      dropUndo: () => set({ undo: null }),
      setStopped: (text) => {
        if (get().stopped !== text) set({ stopped: text });
      },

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
        // 新しい操作を送ったら、前の操作の「元に戻す」は消す（戻せない操作でも。戻すのは、押した直後の操作だけ）
        set((s) => ({ pending: s.pending + 1, undo: null }));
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
      report: async () => {
        if (!api) return null;
        const reply = await api.report();
        if (reply.ok) return reply.text;
        set({ error: { text: reply.error, from: 'op' }, offline: reply.offline === true });
        return null;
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

/**
 * live のとき、3 秒ごとに読み直す。止める関数を返す。画面が隠れている間は読まない（`whileHidden` が true の間は読む：
 * AI が答えたことを知らせるため。隠れたタブのタイマーはブラウザが間引くので、知らせが遅れることがある）
 */
export function startPolling(store: RontenStore, everyMs = 3000, whileHidden: () => boolean = () => false): () => void {
  const timer = setInterval(() => {
    if (document.visibilityState !== 'hidden' || whileHidden()) void store.getState().refresh();
  }, everyMs);
  return () => clearInterval(timer);
}
