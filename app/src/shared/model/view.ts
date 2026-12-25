// 画面へ渡す形（view）と、案件のまとめ（要件定義書）の形。保存しない（状態から毎回作る）。
import type { DecisionId, IssueId, MaterialId, MessageId, PersonId, ThreadId } from '../ids';
import type { Conclusion, Decision, Deletion, Issue, Material, Message, Note, Person, Thread } from './state';
import type { Actor, DecisionKind, DecisionState, LinkType, ThreadState } from './vocab';

// ---------- 画面へ渡す形（view） ----------

/** 人：名簿の欄と、関わるスレッドの数・合意した有効な決定の数 */
export interface ViewPerson extends Person {
  readonly threads: number;
  readonly agreed: number;
}

/**
 * メッセージ：answered は問い（ask）に AI が答えたか。done は下書き（draft）のあとに、そのスレッドで自分の側（あなた・社内）の
 * 発言が入ったか（送ったとみなし、ホームの「送る文の下書き」から外す）。cleared は、AI に聞く欄のクリアで区切った「前の会話」の
 * 問いと、その答え（AI は読まない・答えない）
 */
export interface ViewMessage extends Message {
  readonly answered: boolean;
  readonly done: boolean;
  readonly cleared: boolean;
}

/** 決定：状態（置き換え済みを導いて足す）・置き換えた先・要件の番号の見せ方（`R-001`。番号が無ければ null） */
export interface ViewDecision extends Decision {
  readonly state: DecisionState;
  readonly supersededBy: DecisionId | null;
  readonly label: string | null;
}

/**
 * スレッド：状態（決着・返事待ち・やり取り中）、返事待ちになった時刻と遅れ（replyDays を過ぎた）、AI が読んでいないメッセージがあるか、
 * メッセージ（発言の順。削除したものは入れない）、このスレッドの決定（ID の順）、最後の発言、最後に動いた時刻
 */
export interface ViewThread extends Thread {
  readonly state: ThreadState;
  readonly waitingSince: string | null;
  readonly late: boolean;
  readonly unread: boolean;
  readonly messages: readonly ViewMessage[];
  readonly decisions: readonly DecisionId[];
  readonly last: {
    readonly by: PersonId | null;
    readonly name: string | null;
    readonly text: string;
    readonly at: string | null;
  } | null;
  readonly activity: string;
}

/**
 * 論点の関連（画面に出す形）：dir は out＝この論点から相手へ（保存した向き）、in＝相手からこの論点へ。
 * 相手の論点の題。閉じた論点への関連は、まとめた先の論点に読み替える
 */
export interface ViewLink {
  readonly type: LinkType;
  readonly dir: 'out' | 'in';
  readonly issue: IssueId;
  readonly title: string;
  readonly note: string;
}

/**
 * 資料（一覧に出す形。本文は入れない：`GET /api/material/:id` で読む）。
 * edited：人が画面で直した・ファイルを外で直したあと、AI がまだ読んでいない。missing：本文のファイルが無い。
 * lines：本文の行数（一覧の目安）。conversationBasis：もとにしたもののうち、ホストの写しに入れなかった AI との会話（問いと答え）の数
 * （ホストだけ。手元は 0）
 */
export interface ViewMaterial extends Material {
  readonly edited: boolean;
  readonly missing: boolean;
  readonly lines: number;
  readonly conversationBasis: number;
}

/** 結論：確定したあとに、論点の決定が変わった（確定・取り消し・置き換え）なら review */
export interface ViewConclusion extends Conclusion {
  readonly review: boolean;
}

/**
 * 論点：結論、スレッド（ID の順）、決定（ID の順。すべての状態）、数（スレッド・有効な決定・あなたの確認待ち（決定の案と結論の案）・
 * 返事待ち・遅れ・AI が読んでいない）、最後に動いた時刻
 */
export interface ViewIssue extends Omit<Issue, 'conclusion' | 'links'> {
  readonly conclusion: ViewConclusion | null;
  readonly threads: readonly ThreadId[];
  readonly decisions: readonly DecisionId[];
  /** 関連（出る向きと入る向き。相手の論点の ID の順） */
  readonly links: readonly ViewLink[];
  readonly counts: {
    readonly threads: number;
    readonly active: number;
    readonly pending: number;
    readonly waiting: number;
    readonly late: number;
    readonly unread: number;
  };
  readonly activity: string;
}

/**
 * あなたの確認（ホームの「あなたの確認」。押せば済むもの）：結論の案・決定の案・だれか分からない発言者（name）。
 * 並びは 結論の案 → 決定の案 → 発言者
 */
export interface ViewTodo {
  readonly kind: 'conclusion' | 'decision' | 'speaker';
  readonly issue: IssueId | null;
  readonly thread: ThreadId | null;
  readonly decision: DecisionId | null;
  readonly name: string | null;
}

/**
 * 点検の種類（機械で分かるもの。shared/lint.ts で導く）：stale-summary＝古いかもしれないまとめた資料、
 * changed-copy＝元の資料が変わった・無くなった写し、no-issue＝論点の無い資料、deleted-basis＝根拠の発言が削除された有効な決定
 */
export const LINT_KINDS = ['stale-summary', 'changed-copy', 'no-issue', 'deleted-basis'] as const;
export type LintKind = (typeof LINT_KINDS)[number];

/** 点検の 1 項目：種類・対象（資料 A-… か決定 D-…）・理由（短い文。指す先の ID を含む。画面は題・文の頭に読み替える） */
export interface ViewLint {
  readonly kind: LintKind;
  readonly target: MaterialId | DecisionId;
  readonly reasons: readonly string[];
}

/**
 * 削除したもの（ゴミ箱の 1 件）：種類・ID・題（論点・スレッド・資料）か文の頭（メッセージ）・削除の印・場所（論点・スレッド）。
 * threads は論点の削除で未分類に戻したスレッドの数（ほかは 0）。削除したスレッドの中・削除した論点のスレッドの外のメッセージは入れない
 * （入っているものは、どれも戻せる）
 */
export type ViewTrash = (
  | { readonly kind: 'issue'; readonly id: IssueId }
  | { readonly kind: 'thread'; readonly id: ThreadId }
  | { readonly kind: 'message'; readonly id: MessageId }
  | { readonly kind: 'material'; readonly id: MaterialId }
) & {
  readonly title: string;
  readonly deleted: Deletion;
  readonly issue: IssueId | null;
  readonly thread: ThreadId | null;
  readonly threads: number;
};

export interface ViewRound {
  readonly n: number;
  readonly by: Actor;
  readonly at: string;
  readonly message: string | null;
  readonly changes: readonly string[];
}

/**
 * 画面の見せ方：static＝build の単体 HTML（見るだけ）、live＝手元のサーバー（AI の往復あり）、
 * host＝ホスト型（チームが共有の写しを見て人の op をする。AI のものは出さない。判断 29）
 */
export type ViewMode = 'static' | 'live' | 'host';

/** ホスト型の写しの今（host のときだけ） */
export interface ViewHost {
  /** 手元から最後に publish した時刻（ISO） */
  readonly publishedAt: string;
  /** ログインしている人（Basic のユーザー名か Access のメールアドレス） */
  readonly user: string | null;
  /** ホストで受けて、まだ手元が取り込んでいない人の op の数 */
  readonly pending: number;
}

export interface View {
  readonly mode: ViewMode;
  /** ホスト型の写しの今（mode が host のときだけ） */
  readonly host?: ViewHost;
  readonly project: string;
  readonly generatedAt: string;
  /** あなた（立場が me の人） */
  readonly me: PersonId | null;
  /** 名簿（ID の順） */
  readonly people: readonly ViewPerson[];
  /** だれか分からない発言者（名簿に無い名前の発言。件数の多い順） */
  readonly unknownSpeakers: readonly {
    readonly name: string;
    readonly count: number;
    readonly threads: readonly ThreadId[];
  }[];
  /** 開いている論点（ID の順。まとめた論点・削除した論点は入れない） */
  readonly issues: readonly ViewIssue[];
  /** スレッド（ID の順。issue が null は未分類。削除したものは入れない） */
  readonly threads: readonly ViewThread[];
  /** 決定（ID の順。削除した論点のものは入れない） */
  readonly decisions: readonly ViewDecision[];
  /** 資料（ID の順。削除したものは入れない） */
  readonly materials: readonly ViewMaterial[];
  /** スレッドの外のメッセージ：AI との問いと答え（論点か案件の全体）と、論点のメモ（古い順。削除したもの・削除した論点のものは入れない） */
  readonly asks: readonly ViewMessage[];
  /** AI との会話のクリアの区切り（会話の鍵 → メッセージの採番。クリアを元に戻すときの前の区切り） */
  readonly aiCleared: Readonly<Record<string, number>>;
  /** 削除したもの（ゴミ箱。削除の新しい順） */
  readonly trash: readonly ViewTrash[];
  readonly todo: readonly ViewTodo[];
  /** 点検（機械で分かるもの。種類の順。直せば消える） */
  readonly lint: readonly ViewLint[];
  readonly overview: Note | null;
  /** きょうの報告と、書いたあとの往復の数（0 なら最新） */
  readonly brief: (Note & { readonly behind: number }) | null;
  readonly sources: {
    readonly total: number;
    readonly unread: number;
    readonly changed: number;
    readonly missing: number;
  };
  /** AI がいま画面を待っているか（エージェントが `pull --wait` 中） */
  readonly ai: { readonly live: boolean };
  /** 最近の往復（新しい順） */
  readonly recent: readonly ViewRound[];
  /** 受信箱：まだ AI に渡していない人の操作の数・変更の文・触った論点（ID の順） */
  readonly inbox: { readonly count: number; readonly changes: readonly string[]; readonly issues: readonly IssueId[] };
  readonly replyDays: number;
  /** 案件のタイムゾーン（まとめの日付・AI に見せる日時）。発言の `at` は、時刻つきなら UTC にそろえてある */
  readonly timezone: string;
}

/** 画面の雛形に埋め込む起動データ */
export interface Boot {
  readonly mode: ViewMode;
  readonly view: View | null;
  /** 資料の本文（資料 ID → 本文）。build の単体 HTML（static）だけ。live は省く（GET /api/material/:id で読む） */
  readonly materialTexts?: Readonly<Record<string, string>>;
}

// ---------- 案件のまとめ（要件定義書） ----------

/**
 * だれに出すか：team＝社内向け（社内だけの合意・AI の注記・すべての出どころも入れる）、client＝客先に出す版
 * （客先との合意がある決定だけ。社内のスレッド・AI の注記・未決事項の社内の相手は入れない）、
 * ai＝AI が読む版（社内向けに、データの注意と ID を足す）
 */
export type ReportAudience = 'team' | 'client' | 'ai';

/** 要件の行（有効な決定 1 つ） */
export interface ReportRequirement {
  readonly decision: DecisionId;
  /** `R-001` */
  readonly label: string;
  readonly text: string;
  readonly kind: DecisionKind;
  /** 合意した人の名前と立場（`山田さん（発注元・課長・決裁者）`） */
  readonly agreed: readonly string[];
  /** 確定した日（`YYYY-MM-DD`） */
  readonly at: string | null;
  /** 出どころ（`Backlog LIB-12`・`QA表 No.14`。スレッドが無ければ null） */
  readonly source: string | null;
}

export interface ReportIssue {
  readonly issue: IssueId;
  readonly title: string;
  /** 確定した結論（無ければ null） */
  readonly conclusion: string | null;
  readonly requirements: readonly ReportRequirement[];
}

/** 未決事項：結論の無い（か案の）論点と、その返事待ちのスレッド */
export interface ReportOpen {
  readonly issue: IssueId;
  readonly title: string;
  /** proposed＝結論の案があり確認待ち、none＝結論がまだ、review＝確定のあとに決定が変わった */
  readonly state: 'proposed' | 'none' | 'review';
  readonly waiting: readonly {
    readonly thread: ThreadId;
    readonly source: string;
    /** 相手の名前と立場 */
    readonly with: readonly string[];
    /** 最後に聞いたこと（自分の側の最後の発言） */
    readonly asked: string;
    readonly since: string | null;
  }[];
}

export interface RequirementsDoc {
  readonly audience: ReportAudience;
  readonly title: string;
  readonly generatedAt: string;
  readonly overview: string | null;
  /** 関係者（名前・所属・役割・決裁者。client の版は客先とあなたの側の名前だけ） */
  readonly people: readonly {
    readonly name: string;
    readonly org: string;
    readonly role: string;
    readonly decider: boolean;
  }[];
  /** 章（設定した順・名前の順。章の無い論点は最後の「その他」） */
  readonly chapters: readonly { readonly name: string; readonly issues: readonly ReportIssue[] }[];
  /** 次期・対象外の決定 */
  readonly later: readonly ReportRequirement[];
  readonly open: readonly ReportOpen[];
  /** 変更の記録：置き換えた決定（古い → 新しい） */
  readonly changes: readonly {
    readonly from: ReportRequirement;
    readonly to: ReportRequirement;
  }[];
}
