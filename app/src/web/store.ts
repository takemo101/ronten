// 画面の状態（Zustand）。view はサーバー（か埋め込み）の値をそのまま持ち、開いている画面・論点・スレッド・絞り込みなどの画面の状態は、view の入れ替えで壊さない。
// 公開するのは意図を表す操作（開く・絞る・色を選ぶ・op を送る・元に戻す）。AI へ渡すのはエージェントの pull（画面は受信箱に積むだけ）。
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { IssueId, MaterialId, MessageId, ThreadId } from '../shared/ids';
import { clip } from '../shared/labels';
import type { HumanOp, ReportAudience, View, ViewMode } from '../shared/model';
import type { AgentId, AgentSettingKind, AgentView } from '../shared/model/agentView';
import type { ViewChange } from './aiNotice';
import { agentBusy } from './aiTurn';
import type { AgentApi, Answer, Reply, RontenApi, TextReply } from './api';
import { bellMarkOf } from './bell';
import type { Density, DensityMemory } from './density';
import { type IssueFilter, NO_FILTER } from './issues';
import { DEFAULT_LAYOUT, type IssuesView, type Layout, type LayoutMemory } from './layout';
import { NOTIFY_OFF, type NotifyMemory, type NotifySettings } from './notify';
import { type Opened, type Page, type Pane, placeOf, restorePlace } from './place';
import { replyOrder } from './replyOrder';
import type { ResumeMemory } from './resume';
import { type BellMark, type BellSeen, type FirstVisit, roundsNotice, type SeenRounds } from './seen';
import type { Theme, ThemeMemory } from './theme';

/** AI に聞く対象：開いているスレッド・開いている論点・資料のタブで読んでいる資料・案件の全体 */
export type AiScope = 'thread' | 'issue' | 'material' | 'all';

/** 資料の一覧の絞り込み：文字で探す・関わる論点（null はすべて） */
export interface MaterialFilter {
  readonly query: string;
  readonly issue: IssueId | null;
}

/** まとめの見せ方：要件定義書（一覧）か、論点のつながりの図 */
export type ReportView = 'list' | 'map';

/** まとめの版（画面では社内向けと客先に出す版。AI が読む版は CLI だけ） */
export type Audience = Exclude<ReportAudience, 'ai'>;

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
 * AI の応答を待つ長さ（これを過ぎたら「考え中」をやめて「応答なし」にする）。AI は受け取ったあと、ふつうは 1〜2 分で
 * 最初の op を返すか、また画面を待つ。止まったまま「考え中」を出し続けると、利用者が待ち続けてしまう
 */
export const THINKING_STALL_MS = 2 * 60 * 1000;

/** 押した直後の「元に戻す」：何をしたか・どれについてか（決定の文の頭・論点の題）・戻す op */
export interface Undo {
  readonly text: string;
  readonly about: string | null;
  readonly ops: readonly HumanOp[];
}

/**
 * 確かめるダイアログ（削除・確定の取り消し・保存せずに閉じる・作った秘密を閉じる）。画面の真ん中に出るモーダル（AskDialog.tsx）。
 * `reason` を渡すと、理由（省ける）の欄を出す：その見出し。
 */
export interface Ask {
  readonly title: string;
  readonly lines: readonly string[];
  /** 進めるボタンの言葉（例：削除する） */
  readonly ok: string;
  /** 消す・取り消すなど、戻しにくい操作（進めるボタンを赤に。最初のフォーカスは「やめる」） */
  readonly danger?: boolean;
  readonly reason?: string;
}

/** 確かめた答え（やめる・Esc・× は ok:false） */
export type AskAnswer = { readonly ok: false } | { readonly ok: true; readonly reason: string | null };

/** 場所のリンクをコピーした結果 */
export interface CopiedLink {
  readonly url: string;
  /** 写せたか（写せないブラウザでは、文を選べる形で出す） */
  readonly ok: boolean;
  /** まだ手元に取り込まれていないもの：取り込むと番号が変わることがある */
  readonly unsettled: boolean;
}

export interface RontenState {
  readonly mode: ViewMode;
  readonly view: View | null;
  readonly page: Page;
  readonly opened: Opened | null;
  /** 狭い幅で、一覧・論点・スレッドのどれを見せるか */
  readonly pane: Pane;
  /** 開いているスレッド（null は、論点の最初のスレッドを見せる） */
  readonly thread: ThreadId | null;
  /** スレッドで目立たせる発言（資料の「添付されたメッセージ」「もとにしたもの」から開いた。そこまで送る） */
  readonly focus: MessageId | null;
  /** 論点の一覧を文字で探す */
  readonly query: string;
  readonly filter: IssueFilter;
  /** 資料のタブで読んでいる資料（null は一覧だけ） */
  readonly material: MaterialId | null;
  /** 論点の欄から資料を開いた：その論点（読む画面の頭に「← 論点」）。タブから開いたら null */
  readonly materialFrom: IssueId | null;
  readonly materialFilter: MaterialFilter;
  /** まとめの版 */
  readonly audience: Audience;
  readonly reportView: ReportView;
  /** AI に聞く欄をシート（右・狭い幅では下）で開いているか。4 列の幅では欄は常設（畳むのは side.aiHidden） */
  readonly aiOpen: boolean;
  /** AI に聞く対象（選べないとき、欄は スレッド → 論点 → 全体 の順に読み替える） */
  readonly aiScope: AiScope;
  /** 「AI に聞く」を押した回数（押すたびに入力へフォーカス） */
  readonly aiFocus: number;
  /** 「この発言について AI に聞く」で選んだ発言（AI に聞く欄の入力の上の引用。対象を替える・ほかを開く・送ると外す） */
  readonly aiAbout: MessageId | null;
  /** 一覧を引き出しで開いているか（タブレットの幅） */
  readonly listOpen: boolean;
  /** 論点の画面でボードを見せているか（論点を開くと列の画面になり、← でボードへ） */
  readonly board: boolean;
  /** ベルを最後に開いたときの印（既読）。覚えていなければ null */
  readonly bell: BellMark | null;
  readonly theme: Theme;
  /** 表示の密度（自動・ふつう・コンパクト）。このブラウザに覚える */
  readonly density: Density;
  /** 論点の画面の並び（一覧・論点の列・AI の欄の幅と畳んだか・一覧｜ボード）。覚える */
  readonly side: Layout;
  /** AI が答えたときの知らせ方（音・通知）。このブラウザに覚える */
  readonly notify: NotifySettings;
  /** 「知らせを受け取る」の案内を出すか（閉じたら二度と出さない） */
  readonly notifyHint: boolean;
  /** 前に開いたときの最後の往復の番号（これより新しいきょうの報告に印）。覚えていなければ null */
  readonly since: number | null;
  /** 「はじめに」を出すか（初めて開いたときだけ） */
  readonly intro: boolean;
  readonly thinking: Thinking | null;
  readonly error: { readonly text: string; readonly from: 'poll' | 'op' | 'link' } | null;
  /** 画面のサーバーにつながらない（止まっている）。つながらない間は、決めるボタンを押せない */
  readonly offline: boolean;
  /** 送っている op の数 */
  readonly pending: number;
  /** 押した直後の「元に戻す」（新しい op を送ったら消す：前の操作の帯を、今の操作の帯と取り違えない） */
  readonly undo: Undo | null;
  /** AI が止まった（応答なし・接続が切れた）の画面の中の知らせ。出し入れは知らせ（web/notify.ts）が決める */
  readonly stopped: string | null;
  /** host：op が共有の写しに入った知らせ（入れた順の番号。null は出さない） */
  readonly shared: number | null;
  /** 画面から動かすエージェントの今（live だけ。読むまで・ほかの画面では null） */
  readonly agent: AgentView | null;
  /** 場所のリンクをコピーした知らせ（host。押すたびに新しい値。null は出さない） */
  readonly copied: CopiedLink | null;
  /** 出している確かめるダイアログ（null は出していない） */
  readonly asking: Ask | null;

  go(page: Page): void;
  /** リンクの場所を開けなかった：理由を知らせて、その一覧を開く */
  missLink(page: Page, text: string): void;
  setCopied(copied: CopiedLink | null): void;
  /** エージェントの今を読む（終わっていたら、案件も読み直す） */
  refreshAgent(): Promise<void>;
  selectAgent(id: AgentId | null): Promise<void>;
  /** 選べるモデル・考える深さを読む（数秒かかる） */
  loadAgentSettings(): Promise<void>;
  selectAgentSetting(kind: AgentSettingKind, value: string): Promise<void>;
  /** 「続けて」：画面で決めたことを渡して、AI の番を進めてもらう */
  runAgent(): Promise<void>;
  stopAgent(): Promise<void>;
  answerAgent(request: number, allow: boolean): Promise<void>;
  /** 論点を開く（thread を渡すと、そのスレッドも開いて見せる） */
  openIssue(id: IssueId, thread?: ThreadId | null): void;
  openUnsorted(): void;
  /** スレッドを開く（その論点か未分類も開く）。message を渡すと、その発言まで送って目立たせる */
  openThread(id: ThreadId, message?: MessageId | null): void;
  /** 狭い幅の ←：スレッド → 論点 → 一覧（見せ方がボードなら、論点からはボードへ） */
  back(): void;
  setQuery(query: string): void;
  setFilter(patch: Partial<IssueFilter>): void;
  /** 資料のタブで資料を読む（from は開いた論点。「← 論点」で戻る） */
  openMaterial(id: MaterialId, from?: IssueId | null): void;
  /** 資料の読む画面を閉じて一覧へ */
  closeMaterial(): void;
  setMaterialFilter(patch: Partial<MaterialFilter>): void;
  /** 資料の本文を読む（live はサーバーに聞く。static は起動データの materialTexts） */
  loadMaterial(id: MaterialId): Promise<TextReply>;
  setAudience(audience: Audience): void;
  setReportView(view: ReportView): void;
  /** AI に聞く欄を開く（シート。4 列では畳んだ欄を出す）・入力へフォーカス。scope を渡すと対象も替える */
  openAi(scope?: AiScope): void;
  closeAi(): void;
  /** 4 列の AI の欄を畳む（覚える） */
  foldAi(): void;
  setAiScope(scope: AiScope): void;
  /** 発言について AI に聞く：欄を開き、対象を「このスレッド」に、入力の上にその発言の引用を付けて入力へ */
  askAbout(message: MessageId): void;
  /** 入力の上の引用を外す */
  dropAiAbout(): void;
  /** AI の欄の幅（null で既定）。覚える */
  setAiWidth(width: number | null): void;
  /** 一覧を出す（畳んだ一覧を出す・引き出しを開く） */
  showList(): void;
  closeList(): void;
  /** 論点の画面の見せ方（一覧｜ボード）。覚える */
  setIssuesView(view: IssuesView): void;
  /** 開いた論点から、ボードへ戻る */
  toBoard(): void;
  /** ベルを開いた：今の AI から・往復を既読にする（覚える） */
  markBell(): void;
  setTheme(theme: Theme): void;
  /** 表示の密度を選ぶ。覚える */
  setDensity(density: Density): void;
  /** 一覧の幅を変える（null で既定に戻す）。覚える */
  setSideWidth(width: number | null): void;
  /** 論点の列の幅を変える（null で既定に戻す）。覚える */
  setMidWidth(width: number | null): void;
  toggleSide(): void;
  setNotify(patch: Partial<NotifySettings>): void;
  closeNotifyHint(): void;
  closeIntro(): void;
  clearError(): void;
  /** 書きかけ（発言を記録・AI に聞く。対象ごとの鍵）。覚えたもの（無ければ空） */
  draftOf(key: string): string;
  setDraft(key: string, text: string): void;
  /** サーバーから読み直す（op を送っている間は、読まない） */
  refresh(): Promise<void>;
  /** op を送って、返った view で描き直す。成功したら true */
  run(op: HumanOp): Promise<boolean>;
  /** op を順に送る（失敗したら、そこで止める）。全部できたら true */
  runAll(ops: readonly HumanOp[]): Promise<boolean>;
  /** op を送り、できたら「元に戻す」を出す（関数なら、返った view から作る：足したものの ID が要るとき。null なら出さない） */
  act(op: HumanOp, undo: Undo | ((view: View) => Undo | null)): Promise<boolean>;
  runUndo(): Promise<void>;
  dropUndo(): void;
  setStopped(text: string | null): void;
  /** 共有の写しに入った知らせを消す（その番号のときだけ。あとの op の知らせは残す） */
  dropShared(n: number): void;
  /** 確かめるダイアログを出して、答えを待つ（前のダイアログが残っていたら、それは「やめる」にする） */
  ask(spec: Ask): Promise<AskAnswer>;
  /** ダイアログの答え（AskDialog が呼ぶ） */
  settleAsk(answer: AskAnswer): void;
}

export type RontenStore = StoreApi<RontenState>;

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
  readonly mode: ViewMode;
  readonly view: View | null;
  readonly api: RontenApi | null;
  /** 画面から動かすエージェント（live だけ。省くと無い） */
  readonly agentApi?: AgentApi;
  /** 資料の本文（static の起動データ。資料 ID → 本文）。live は api で読む */
  readonly materialTexts?: Readonly<Record<string, string>>;
  /** 前に開いた往復を覚える先（省くと覚えない・印を出さない） */
  readonly seen?: SeenRounds;
  /** ベルの既読を覚える先（省くと覚えない。開くまで、どれも新しい） */
  readonly bellSeen?: BellSeen;
  /** 初めて開いたかを覚える先（省くと「はじめに」を出さない） */
  readonly firstVisit?: FirstVisit;
  /** 色のモードを覚える先（省くと覚えない。システムに従う） */
  readonly themeMemory?: ThemeMemory;
  /** 表示の密度を覚える先（省くと覚えない。自動） */
  readonly densityMemory?: DensityMemory;
  /** 論点の画面の並びを覚える先（省くと覚えない。既定の幅） */
  readonly layoutMemory?: LayoutMemory;
  /** 最後に開いていた所・書きかけを覚える先（省くと、開き直したら きょう から） */
  readonly resume?: ResumeMemory;
  /** 知らせ方を覚える先（省くと覚えない。どちらもオフ・案内も出さない） */
  readonly notifyMemory?: NotifyMemory;
  /** view が入れ替わるたびに呼ぶ（AI が答えたときの知らせ） */
  readonly onView?: (change: ViewChange) => void;
  /** 時刻（テストで差し替える） */
  readonly now?: () => number;
}): RontenStore {
  const { api, agentApi, seen, bellSeen, firstVisit, themeMemory, densityMemory, layoutMemory, resume, notifyMemory } =
    options;
  const now = options.now ?? Date.now;
  // 応答の順序：新しく始めた呼び出しの結果だけを使う（遅れて届いた古い state で、op の結果を戻さない）
  const order = replyOrder();
  // 前に開いた往復は、最初の view を読んだときに 1 度だけ思い出す。覚えるのは、見た最後の往復
  const notice = roundsNotice(seen);
  // 書きかけ（描き直しに使わない値なので、状態に入れない）。覚える先があれば、そこにも
  const drafts = new Map<string, string>();
  // 確かめるダイアログの答えを返す先（描き直しに使わないので、状態に入れない）
  let answer: ((a: AskAnswer) => void) | null = null;

  /** 最後に開いていた所へ戻す（論点が無くなっていたら一覧） */
  const restore = (view: View) => restorePlace(view, resume?.recallPlace(view.project) ?? null);

  const store = createStore<RontenState>()((set, get) => {
    /** 応答を受け入れる：失敗は知らせに、成功は（ほかの応答より古くなければ）view を入れ替える。成功なら true */
    const accept = (seq: number, reply: Reply, from: 'poll' | 'op'): boolean => {
      if (!reply.ok) {
        set({ error: { text: reply.error, from }, offline: reply.offline === true });
        return false;
      }
      if (!order.take(seq)) return true;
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
        ...(prev === null ? { ...restore(reply.view), bell: bellSeen?.recall(reply.view.project) ?? null } : {}),
      });
      const agent = get().agent?.selected != null;
      options.onView?.({ prev, next: reply.view, before: thinking, after, own: from === 'op', agent });
      return true;
    };

    /** エージェントの今を受け入れる。人が押したもの（loud）の失敗は知らせる */
    const acceptAgent = async (reply: Promise<Answer<AgentView>> | undefined, loud: boolean): Promise<void> => {
      const r = await reply;
      if (!r) return;
      if (!r.ok) {
        if (loud) set({ error: { text: r.error, from: 'op' }, offline: r.offline === true });
        return;
      }
      const before = agentBusy(get().agent);
      set({ agent: r.value });
      if (before && !agentBusy(r.value)) await get().refresh();
    };

    const layout = (patch: Partial<Layout>) => {
      const side = { ...get().side, ...patch };
      layoutMemory?.remember(side);
      set({ side });
    };

    const since = options.view ? notice(options.view) : undefined;
    const side = layoutMemory?.recall() ?? DEFAULT_LAYOUT;
    /** 論点・スレッドを開いたときに閉じるもの（ボード・一覧の引き出し・AI のシート・目立たせる発言） */
    const opening = {
      page: 'issues',
      board: false,
      listOpen: false,
      aiOpen: false,
      focus: null,
      aiAbout: null,
    } as const;
    return {
      mode: options.mode,
      view: options.view,
      page: 'home',
      opened: null,
      pane: 'list',
      thread: null,
      focus: null,
      query: '',
      filter: NO_FILTER,
      material: null,
      materialFrom: null,
      materialFilter: { query: '', issue: null },
      audience: 'team',
      reportView: 'list',
      aiOpen: false,
      aiScope: 'thread',
      aiFocus: 0,
      aiAbout: null,
      listOpen: false,
      board: side.view === 'board',
      bell: options.view ? (bellSeen?.recall(options.view.project) ?? null) : null,
      theme: themeMemory?.recall() ?? 'system',
      density: densityMemory?.recall() ?? 'auto',
      side,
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
      shared: null,
      agent: null,
      copied: null,
      asking: null,
      ...(options.view ? restore(options.view) : {}),

      go: (page) =>
        set((s) => ({
          page,
          pane: 'list',
          aiOpen: false,
          aiAbout: null,
          listOpen: false,
          materialFrom: null,
          board: page === 'issues' ? s.side.view === 'board' : s.board,
        })),
      missLink: (page, text) => {
        set({ opened: null, thread: null, focus: null, material: null });
        get().go(page);
        set({ error: { text, from: 'link' } });
      },
      setCopied: (copied) => set({ copied }),
      refreshAgent: () => acceptAgent(agentApi?.state(), false),
      selectAgent: (id) => acceptAgent(agentApi?.select(id), true),
      loadAgentSettings: () => acceptAgent(agentApi?.settings(), true),
      selectAgentSetting: (kind, value) => acceptAgent(agentApi?.selectSetting(kind, value), true),
      runAgent: () => acceptAgent(agentApi?.run(), true),
      stopAgent: () => acceptAgent(agentApi?.stop(), true),
      answerAgent: (request, allow) => acceptAgent(agentApi?.answer(request, allow), true),
      openIssue: (id, thread = null) =>
        set({ ...opening, opened: { kind: 'issue', id }, thread, pane: thread ? 'thread' : 'issue' }),
      openUnsorted: () => set({ ...opening, opened: { kind: 'unsorted' }, thread: null, pane: 'issue' }),
      openThread: (id, message = null) => {
        const issue = get().view?.threads.find((t) => t.id === id)?.issue ?? null;
        set({
          ...opening,
          opened: issue === null ? { kind: 'unsorted' } : { kind: 'issue', id: issue },
          thread: id,
          focus: message,
          pane: 'thread',
        });
      },
      back: () =>
        set((s) =>
          s.pane === 'thread'
            ? { pane: 'issue' }
            : { pane: 'list', ...(s.side.view === 'board' ? { board: true } : {}) },
        ),
      setQuery: (query) => set({ query }),
      setFilter: (patch) => set((s) => ({ filter: { ...s.filter, ...patch } })),
      openMaterial: (id, from = null) =>
        set({ page: 'materials', material: id, materialFrom: from, aiOpen: false, aiAbout: null, listOpen: false }),
      closeMaterial: () => set({ material: null, materialFrom: null }),
      setMaterialFilter: (patch) => set((s) => ({ materialFilter: { ...s.materialFilter, ...patch } })),
      loadMaterial: async (id) => {
        if (api) return api.material(id);
        const text = options.materialTexts?.[id];
        return text === undefined ? { ok: false, error: 'この画面には資料の本文が入っていません' } : { ok: true, text };
      },
      setAudience: (audience) => set({ audience }),
      setReportView: (reportView) => set({ reportView }),
      openAi: (scope) => {
        if (get().side.aiHidden) layout({ aiHidden: false });
        set((s) => ({ aiOpen: true, aiFocus: s.aiFocus + 1, ...(scope ? { aiScope: scope } : {}) }));
      },
      closeAi: () => set({ aiOpen: false }),
      foldAi: () => {
        layout({ aiHidden: true });
        set({ aiOpen: false });
      },
      setAiScope: (aiScope) => set({ aiScope, aiAbout: null }),
      askAbout: (message) => {
        get().openAi('thread');
        set({ aiAbout: message });
      },
      dropAiAbout: () => set({ aiAbout: null }),
      setAiWidth: (ai) => layout({ ai }),
      showList: () => {
        if (get().side.hidden) layout({ hidden: false });
        set({ listOpen: true });
      },
      closeList: () => set({ listOpen: false }),
      setIssuesView: (view) => {
        layout({ view });
        set({ board: view === 'board', listOpen: false });
      },
      toBoard: () => set({ board: true, pane: 'list' }),
      markBell: () => {
        const view = get().view;
        if (!view) return;
        const mark = bellMarkOf(view);
        bellSeen?.remember(view.project, mark);
        set({ bell: mark });
      },
      setTheme: (theme) => {
        themeMemory?.remember(theme);
        set({ theme });
      },
      setDensity: (density) => {
        densityMemory?.remember(density);
        set({ density });
      },
      setSideWidth: (width) => layout({ width }),
      setMidWidth: (mid) => layout({ mid }),
      toggleSide: () => layout({ hidden: !get().side.hidden }),
      setNotify: (patch) => {
        const notify = { ...get().notify, ...patch };
        notifyMemory?.remember(notify);
        set({ notify });
      },
      closeNotifyHint: () => {
        notifyMemory?.markHintSeen();
        set({ notifyHint: false });
      },
      closeIntro: () => {
        firstVisit?.markSeen();
        set({ intro: false });
      },
      clearError: () => set({ error: null }),
      draftOf: (key) => {
        const project = get().view?.project;
        return drafts.get(key) ?? (project && resume ? resume.recallDraft(project, key) : '');
      },
      setDraft: (key, text) => {
        drafts.set(key, text);
        const project = get().view?.project;
        if (project) resume?.rememberDraft(project, key, text);
      },

      refresh: async () => {
        if (!api || get().pending > 0) return;
        const seq = order.start();
        const reply = await api.state();
        if (get().pending > 0) return; // 読んでいる間に op を送った：その結果を待つ
        accept(seq, reply, 'poll');
      },
      run: async (op) => {
        if (!api) return false;
        const seq = order.start();
        // 新しい操作を送ったら、前の操作の「元に戻す」は消す（戻すのは、押した直後の操作だけ）
        set((s) => ({ pending: s.pending + 1, undo: null }));
        try {
          const ok = accept(seq, await api.op(op), 'op');
          if (ok && options.mode === 'host') set({ shared: seq });
          if (ok && op.op === 'ask_ai') void get().refreshAgent();
          return ok;
        } finally {
          set((s) => ({ pending: s.pending - 1 }));
        }
      },
      runAll: async (ops) => {
        for (const op of ops) if (!(await get().run(op))) return false;
        return true;
      },
      act: async (op, undo) => {
        const ok = await get().run(op);
        const view = get().view;
        const made = !ok ? null : typeof undo === 'function' ? (view ? undo(view) : null) : undo;
        if (made) set({ undo: { ...made, about: made.about === null ? null : clip(made.about, 24) } });
        return ok;
      },
      runUndo: async () => {
        const undo = get().undo;
        set({ undo: null });
        if (undo) await get().runAll(undo.ops);
      },
      dropUndo: () => set({ undo: null }),
      setStopped: (text) => {
        if (get().stopped !== text) set({ stopped: text });
      },
      dropShared: (n) => {
        if (get().shared === n) set({ shared: null });
      },
      ask: (spec) => {
        answer?.({ ok: false });
        set({ asking: spec });
        return new Promise<AskAnswer>((resolve) => {
          answer = resolve;
        });
      },
      settleAsk: (a) => {
        const settle = answer;
        answer = null;
        set({ asking: null });
        settle?.(a);
      },
    };
  });
  // 最後に開いていた所を覚える（ページ・開いている論点が変わったとき）
  if (resume) {
    store.subscribe((s, p) => {
      if (!s.view || (s.page === p.page && s.opened === p.opened)) return;
      resume.rememberPlace(s.view.project, placeOf(s.page, s.opened));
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

/** エージェントの今を読み続ける：動いている間は細かく（途中の文・許可の確認）、ほかは画面の読み直しと同じ間で */
export function startAgentPolling(store: RontenStore, busyMs = 700, idleMs = 3000): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const tick = async (): Promise<void> => {
    await store.getState().refreshAgent();
    if (!stopped) timer = setTimeout(() => void tick(), agentBusy(store.getState().agent) ? busyMs : idleMs);
  };
  void tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
