// 画面へ渡す形（view）。保存しない（状態から毎回作る）。
import type { AnswerId, FactId, IntakeId, IssueId, ItemId, LetterId, MemoId } from '../ids';

import type { AiRequest, Answer, Fact, Intake, Issue, Item, LetterState, Message, Rule, Story } from './state';
import type {
  Actor,
  AnswerVia,
  ConclusionState,
  FactState,
  FlagType,
  ItemStatus,
  Phase,
  Turn,
  ViewLinkType,
} from './vocab';

// ---------- 画面へ渡す形（view） ----------

export interface ViewFlag {
  readonly type: FlagType;
  readonly note: string;
  readonly items: readonly ItemId[];
}

export interface ViewItem extends Omit<Item, 'created'> {
  readonly autoFlags: readonly ViewFlag[];
  /** この確認事項の回答（古い順） */
  readonly answers: readonly Answer[];
  /** 未決（open・asking）の質問に関係する、今効いている決まり（タグ・文字の近さ。最大 3。ほかは空） */
  readonly relatedFacts: readonly FactId[];
}

/** 画面の決まり：状態（置き換え済みを導いて足す）と、置き換えた先（置き換え済みのときだけ） */
export interface ViewFact extends Fact {
  readonly state: FactState;
  readonly supersededBy: FactId | null;
}

export interface ViewLink {
  readonly type: ViewLinkType;
  /** out：この論点から相手へ。in：相手からこの論点へ */
  readonly dir: 'out' | 'in';
  readonly issue: IssueId;
  readonly title: string;
  readonly note: string;
}

export interface ViewIssue extends Omit<Issue, 'flags' | 'created' | 'links'> {
  readonly flags: readonly ViewFlag[];
  readonly autoFlags: readonly ViewFlag[];
  readonly items: readonly ViewItem[];
  readonly phase: Phase;
  readonly turn: Turn;
  /** 次の一手（だれが何をするか。短い文） */
  readonly next: string;
  readonly links: readonly ViewLink[];
  readonly counts: {
    /** 深掘りしていない回答 */
    readonly unexplored: number;
    /** この論点の、今効いている（有効で置き換えられていない）決まり */
    readonly facts: number;
  };
  /** 論点のやり取り（チャットのように時間順。古い順） */
  readonly timeline: readonly ViewMessage[];
}

/**
 * 論点のやり取りの 1 件。side は吹き出しの向き：us＝こちらから相手へ、them＝相手から、me＝人（覚え書き・AI への問い・頼みごと）、ai＝AI。
 * item（K-…）があるものは、どの質問のやり取りかの札になる
 */
export type ViewMessage =
  | {
      readonly kind: 'question';
      readonly at: string;
      readonly side: 'us';
      readonly item: ItemId;
      /** 何を確かめる質問か（確認事項の文） */
      readonly about: string;
      /** 相手に出す文（案が無ければ確認事項の文） */
      readonly text: string;
      readonly party: string | null;
      /** todo：AI がまだ案を書いていない。proposed：案（人が OK するまで出さない）。approved：OK 済み・まだ送っていない。sent：送った */
      readonly state: 'todo' | 'proposed' | 'approved' | 'sent' | 'rejected';
      readonly by: 'ai' | 'human';
      readonly sentAt: string | null;
      /** 相手の道具の参照（元の質問）。コピーする文に添える */
      readonly ext: string | null;
      /** この問いが生まれた相手の返事（A-…） */
      readonly from: AnswerId | null;
      readonly itemStatus: ItemStatus;
    }
  | {
      readonly kind: 'reply';
      readonly at: string;
      readonly side: 'them';
      readonly item: ItemId;
      readonly about: string;
      readonly answer: AnswerId;
      readonly text: string;
      readonly from: string | null;
      readonly via: AnswerVia;
      /** どこから来たか（取り込みの名前・表のパス） */
      readonly source: string | null;
      readonly explored: boolean;
    }
  | {
      readonly kind: 'memo';
      readonly at: string;
      readonly side: 'me';
      readonly memo: MemoId;
      readonly text: string;
    }
  | { readonly kind: 'decided'; readonly at: string; readonly side: 'ai'; readonly text: string }
  | {
      readonly kind: 'conclusion';
      readonly at: string;
      readonly side: 'ai';
      readonly state: ConclusionState;
      readonly text: string;
      readonly why: string;
      readonly risks: readonly string[];
      readonly by: 'ai' | 'human';
      readonly reason: string | null;
      readonly decidedAt: string | null;
    }
  /** 人が「結論を出して」と頼んだ（まだ案が出ていない） */
  | { readonly kind: 'want_conclusion'; readonly at: string; readonly side: 'me' }
  /** AI のメッセージ（この論点が対象のもの）。item があれば、その質問への注意（送る前に など） */
  | {
      readonly kind: 'message';
      readonly at: string;
      readonly side: 'ai';
      readonly text: string;
      readonly item: ItemId | null;
    }
  /**
   * 相手に出す文（L-…）：人が選んだ質問を、AI が 1 通の文にしたもの。points は入れた質問（何を確かめるか・今の状態）。
   * state：requested（AI が書く番）・proposed（案）・approved（OK・未送）・sent（送った）・rejected（別案を頼んだ。reason）
   */
  | {
      readonly kind: 'letter';
      readonly at: string;
      readonly side: 'us';
      readonly letter: LetterId;
      readonly party: string;
      readonly text: string;
      readonly state: LetterState;
      readonly by: 'ai' | 'human';
      readonly reason: string | null;
      readonly sentAt: string | null;
      readonly points: readonly {
        readonly item: ItemId;
        readonly about: string;
        readonly itemStatus: ItemStatus;
        /** その質問への回答がもうあるか（返事で解決したか） */
        readonly answered: boolean;
      }[];
    }
  /**
   * 相手に出した文への返事（原文）。resolved は、AI がこの返事から振り分けた回答（どの質問が答えられたか）。
   * read が false の間は、AI がまだ振り分けていない
   */
  | {
      readonly kind: 'letter_reply';
      readonly at: string;
      readonly side: 'them';
      readonly letter: LetterId;
      readonly intake: IntakeId;
      readonly from: string;
      readonly text: string;
      readonly read: boolean;
      readonly resolved: readonly { readonly item: ItemId; readonly about: string; readonly answer: AnswerId }[];
    };

/** 人がやること（ホームの「やること」）。押せば済むものだけ（振り分け・見直しは AI の仕事なので入れない） */
export interface ViewTodo {
  /**
   * conclusion：結論の案を確かめる。draft：質問の案を確かめる。send：承認済みの質問を相手に送る。
   * nudge：送ってから replyDays を過ぎても返事が無い。internal：社内で決める（答えはエージェントに伝える）。
   * assign：だれに聞くか（確認先）を決める。rule：提案中のルールを確かめる。
   * facts：論点（null は論点なし）の決まりの候補を確かめる
   */
  readonly kind: 'conclusion' | 'facts' | 'draft' | 'send' | 'nudge' | 'internal' | 'assign' | 'rule';
  readonly issue: IssueId | null;
  readonly item: ItemId | null;
  /** send・nudge の確認先 */
  readonly party: string | null;
  readonly text: string;
}

export interface ViewRound {
  readonly n: number;
  readonly by: Actor;
  readonly at: string;
  readonly message: string | null;
  readonly changes: readonly string[];
}

/** 人から AI への依頼（画面の「頼む」）。issue・item がどちらも null は案件の全体 */
export type ViewRequest = AiRequest;

export interface View {
  readonly mode: 'static' | 'live';
  readonly project: string;
  readonly generatedAt: string;
  readonly parties: readonly string[];
  readonly internalParty: string;
  readonly story: Story | null;
  /** あらすじを書いたあとの往復の数（0 なら最新。多いほど、あらすじが古い） */
  readonly storyBehind: number;
  readonly sources: {
    readonly total: number;
    readonly unread: number;
    readonly changed: number;
    readonly missing: number;
  };
  /** 閉じた（統合された）論点は含めない。保留は含める */
  readonly issues: readonly ViewIssue[];
  readonly unassigned: readonly ViewItem[];
  readonly intakes: readonly Intake[];
  /** タグと件数（論点・確認事項） */
  readonly tags: readonly { readonly name: string; readonly issues: number; readonly items: number }[];
  readonly todo: readonly ViewTodo[];
  /** AI がいま画面を待っているか（エージェントが `pull --wait` 中）。true なら、画面で決めたことはすぐ AI に届き、AI が続ける */
  readonly ai: { readonly live: boolean };
  /**
   * 相手に出す下書き（確認先ごと。承認済みの質問の案と OK 済みの文。中身は export と同じ）。
   * items・letters は、その確認先の mark_sent で送る 1 点の質問の ID と、文の ID（送り済みを戻す op を作るため）
   */
  readonly outbox: readonly {
    readonly party: string;
    readonly count: number;
    readonly text: string;
    readonly items: readonly ItemId[];
    readonly letters: readonly LetterId[];
  }[];
  /** 最近の往復（新しい順） */
  readonly recent: readonly ViewRound[];
  readonly rules: readonly Rule[];
  /** 決まり（全件。ID の順） */
  readonly facts: readonly ViewFact[];
  /** 決まりの区分（設定の factKinds の順） */
  readonly factKinds: readonly string[];
  readonly messages: readonly Message[];
  /** 人から AI への依頼（全件。古い順）。答えていないものは AI の番 */
  readonly requests: readonly ViewRequest[];
  /** 受信箱：まだ AI に渡していない人の操作の数・変更の文・触った論点（ID の順。未分類の質問だけなら空） */
  readonly inbox: { readonly count: number; readonly changes: readonly string[]; readonly issues: readonly IssueId[] };
}

/** 画面の雛形に埋め込む起動データ */
export interface Boot {
  readonly mode: 'static' | 'live';
  readonly view: View | null;
}
