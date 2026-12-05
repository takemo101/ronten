// 決める操作（質問のカード・結論のカード・いまのカードで使う）：その場のボタンで済ませる。済んだら view が変わり、静かに次へ。
// 質問の案（この質問で OK・直す・やめる）／結論の案（確定する・直して確定・却下。確定のあと 5 秒「元に戻す」、確定した結論は
// いつでも「確定を取り消す」）／送る（コピー → 送り済みにする → 5 秒「元に戻す」）。「結論の案を頼む」は AI に頼む欄にある。
// 1 つのカードに主ボタンは 1 つ。

import { useState } from 'react';
import { type IssueId, ITEM_ID, type ItemId, LETTER_ID, type LetterId } from '../../shared/ids';
import type { HumanOp, View, ViewIssue } from '../../shared/model';
import { useLive, useRontenStore } from '../context';
import { partyChoices } from '../parties';
import type { RontenStore } from '../store';
import { CopyButton, useField, useRun, useWriting } from './parts';
import { addedIntake } from './Withdraw';

/** 質問の文を直す（`edit_draft`。直した質問は承認済みになる） */
export function DraftEdit({
  item,
  text: draft,
  submit,
  onDone,
}: {
  readonly item: ItemId;
  readonly text: string;
  readonly submit: string;
  readonly onDone: () => void;
}) {
  const { busy, run } = useRun();
  const text = useField(draft);
  return (
    <form
      className="sub-form"
      aria-label={`${item} の質問を直す`}
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run({ op: 'edit_draft', item, text: text.value.trim() })) {
          text.reset();
          onDone();
        }
      }}
    >
      <label className="field">
        <span>質問の文を直す</span>
        <textarea rows={3} value={text.value} onChange={(e) => text.set(e.target.value)} />
      </label>
      <div className="actions">
        <button type="submit" className="btn primary compact" disabled={busy || !text.value.trim()} aria-busy={busy}>
          {submit}
        </button>
        <button
          type="button"
          className="btn quiet compact"
          onClick={() => {
            text.reset();
            onDone();
          }}
        >
          閉じる
        </button>
      </div>
    </form>
  );
}

/** 別案の依頼の文の、頼むことの前の印（`別案を：どうしてほしいか`） */
const REDRAFT = '別案を：';
/** 何への別案かを文の頭に書くときの、ID の並べ方（`K-0008・K-0009 の別案を：…`） */
const AND = '・';
const OF = ' の';

/**
 * 別案を AI に頼む op（`ask_ai`）。依頼の文はここだけで組み立て、読み戻すのは `redraftAsked` だけ
 * （質問の案 1 点は item で、案のまとまり・相手に出す文は文の頭の ID で、何への別案かを示す）
 */
export const redraftOf = {
  item: (item: ItemId, note: string): HumanOp => ({ op: 'ask_ai', issue: null, item, text: `${REDRAFT}${note}` }),
  items: (issue: IssueId, items: readonly ItemId[], note: string): HumanOp => ({
    op: 'ask_ai',
    issue,
    item: null,
    text: `${items.join(AND)}${OF}${REDRAFT}${note}`,
  }),
  letter: (issue: IssueId, letter: LetterId, note: string): HumanOp => ({
    op: 'ask_ai',
    issue,
    item: null,
    text: `${letter}${OF}${REDRAFT}${note}`,
  }),
};

/** 依頼が何への別案か（質問・文の ID）。`redraftOf` の形でない依頼は空 */
function redraftTargets(r: View['requests'][number]): readonly string[] {
  const at = r.text.indexOf(REDRAFT);
  if (at === 0) return r.item ? [r.item] : [];
  const head = r.text.slice(0, Math.max(at, 0));
  if (!head.endsWith(OF)) return [];
  const ids = head.slice(0, -OF.length).split(AND);
  return ids.every((id) => ITEM_ID.test(id) || LETTER_ID.test(id)) ? ids : [];
}

/** この質問の案・文の別案を AI に頼んで、まだ答えが無い（まとまりで頼んだ別案も、その中の質問ごとに） */
export const redraftAsked = (view: View, id: ItemId | LetterId): boolean =>
  view.requests.some((r) => r.answer === null && redraftTargets(r).includes(id));

/**
 * 別案を頼む：どうしてほしいかを書いて（必須）、AI に書き直してもらう。
 * 送る op は呼び出し側が `redraftOf` で作る
 */
export function RedraftForm({
  toOp,
  count = 1,
  onDone,
}: {
  readonly toOp: (note: string) => HumanOp;
  /** 何点の書き直しか（2 点以上なら見出しに添える） */
  readonly count?: number;
  readonly onDone: () => void;
}) {
  const { busy, run } = useRun();
  const [note, setNote] = useState('');
  return (
    <form
      className="sub-form"
      aria-label="別案を頼む"
      onSubmit={async (e) => {
        e.preventDefault();
        const why = note.trim();
        if (why && (await run(toOp(why)))) {
          setNote('');
          onDone();
        }
      }}
    >
      <label className="field">
        <span>どうしてほしいか{count > 1 ? `（${count} 件）` : ''}</span>
        <input
          type="text"
          placeholder="もっと短く／選択肢をつけて／丁寧すぎない言い方で"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="actions">
        <button type="submit" className="btn primary compact" disabled={busy || !note.trim()} aria-busy={busy}>
          頼む
        </button>
        <button type="button" className="btn quiet compact" onClick={onDone}>
          閉じる
        </button>
        {note.trim() ? null : <span className="small muted">書くと押せます。</span>}
      </div>
    </form>
  );
}

/** まとめる質問の 1 点（案・1 通の中の 1 点） */
export interface DraftPoint {
  readonly item: ItemId;
  readonly text: string;
}

/**
 * 質問の案（n 点）：同じ論点・同じ確認先に AI が何点か出した案から、相手に出すものを選ぶ（既定は全部）。
 * 選んだ点で 1 通にする（`choose_drafts`。選ばなかった点は案のまま残る：あとで選ぶか、1 点ずつ「聞かない」）。
 * 点ごとに直せる（直した点は承認済みになり、1 通のほうへ移る）。
 * 「別案を頼む」は、選んでいる点（選んでいなければ全部）を AI に書き直してもらう
 */
export function DraftsChooser({
  issue,
  party,
  points,
  lead = true,
}: {
  readonly issue: IssueId;
  readonly party: string | null;
  readonly points: readonly DraftPoint[];
  /** 画面の主ボタンをここに置くか（そうでなければ枠のボタン） */
  readonly lead?: boolean;
}) {
  const live = useLive();
  const [off, setOff] = useState<ReadonlySet<ItemId>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const chosen = points.filter((p) => !off.has(p.item)).map((p) => p.item);
  const toggle = (item: ItemId) => {
    const next = new Set(off);
    if (next.has(item)) next.delete(item);
    else next.add(item);
    setOff(next);
  };
  return (
    <fieldset className="drafts">
      <legend className="sr-only">送る質問を選ぶ</legend>
      <ol className="draft-points">
        {points.map((p) => (
          <li key={p.item} className="draft-point">
            {editing === p.item ? (
              <DraftEdit item={p.item} text={p.text} submit="直して入れる" onDone={() => setEditing(null)} />
            ) : (
              <>
                {live ? (
                  <label className="draft-check">
                    <input
                      type="checkbox"
                      checked={!off.has(p.item)}
                      onChange={() => toggle(p.item)}
                      aria-label={`${p.item} を入れる`}
                    />
                    <span className="pre">{p.text}</span>
                  </label>
                ) : (
                  <p className="draft-check pre">{p.text}</p>
                )}
                {live ? (
                  <button
                    type="button"
                    className="btn quiet compact"
                    aria-label={`${p.item} を直す`}
                    onClick={() => setEditing(p.item)}
                  >
                    直す
                  </button>
                ) : null}
              </>
            )}
          </li>
        ))}
      </ol>
      {live ? (
        <ChooseDraftsBar issue={issue} party={party} items={points.map((p) => p.item)} chosen={chosen} lead={lead} />
      ) : null}
    </fieldset>
  );
}

/**
 * 選んだ案で文を作ってもらう（`choose_drafts`）・別案を頼む（選んでいる案、選んでいなければ全部）の行。
 * ルームの案のまとまりと、いまのカードで同じ行
 */
export function ChooseDraftsBar({
  issue,
  party,
  items,
  chosen,
  lead,
}: {
  readonly issue: IssueId;
  readonly party: string | null;
  /** まとまりの案の全部 */
  readonly items: readonly ItemId[];
  /** そのうち文に入れる案 */
  readonly chosen: readonly ItemId[];
  /** 画面の主ボタンをここに置くか（そうでなければ枠のボタン） */
  readonly lead: boolean;
}) {
  const { busy, run } = useRun();
  const [redraft, setRedraft] = useState(false);
  useWriting(`group:${items.join(',')}`, redraft);
  const asked = chosen.length > 0 ? chosen : items;
  if (redraft) {
    return (
      <RedraftForm
        toOp={(note) => redraftOf.items(issue, asked, note)}
        count={asked.length}
        onDone={() => setRedraft(false)}
      />
    );
  }
  return (
    <div className="actions">
      <button
        type="button"
        className={lead ? 'btn primary compact' : 'btn second compact'}
        disabled={busy || chosen.length === 0}
        aria-busy={busy}
        onClick={() => void run({ op: 'choose_drafts', issue, party, chosen: [...chosen] })}
      >
        選んだ {chosen.length} 件で文を作ってもらう
      </button>
      <button type="button" className="btn second compact" disabled={busy} onClick={() => setRedraft(true)}>
        別案を頼む
      </button>
      {chosen.length === 0 ? (
        <span className="small warn-text">1 つ以上選んでください</span>
      ) : chosen.length < items.length ? (
        <span className="small muted">選ばなかった {items.length - chosen.length} 件は、案のまま残ります</span>
      ) : null}
    </div>
  );
}

/** 結論を却下する・確定を取り消す（`reject_conclusion`。理由は任意） */
export function RejectConclusionForm({
  issue,
  label,
  submit,
  onDone,
}: {
  readonly issue: ViewIssue;
  readonly label: string;
  readonly submit: string;
  readonly onDone: () => void;
}) {
  const { busy, run } = useRun();
  const [reason, setReason] = useState('');
  return (
    <form
      className="sub-form"
      aria-label={submit}
      onSubmit={async (e) => {
        e.preventDefault();
        const why = reason.trim();
        if (await run({ op: 'reject_conclusion', issue: issue.id, ...(why ? { reason: why } : {}) })) onDone();
      }}
    >
      <label className="field">
        <span>{label}</span>
        <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="actions">
        <button type="submit" className="btn primary compact" disabled={busy} aria-busy={busy}>
          {submit}
        </button>
        <button type="button" className="btn quiet compact" onClick={onDone}>
          閉じる
        </button>
      </div>
    </form>
  );
}

/** 確定したあと 5 秒の「元に戻す」（案に戻す。送り済みにしたときと同じ部品） */
const offerUnconfirm = (store: RontenStore, issue: IssueId) =>
  store.getState().offerUndo('結論を確定しました', [{ op: 'undo_conclusion', issue }]);

/** 結論の案：確定する・直して確定・却下（理由）。確定したら 5 秒「元に戻す」 */
export function ConclusionActions({ issue }: { readonly issue: ViewIssue }) {
  const store = useRontenStore();
  const { live, busy, run } = useRun();
  const [mode, setMode] = useState<'view' | 'edit' | 'reject'>('view');
  if (!live) return null;
  if (mode === 'edit') return <ConclusionForm issue={issue} submit="直して確定" onCancel={() => setMode('view')} />;
  if (mode === 'reject') {
    return (
      <RejectConclusionForm
        issue={issue}
        label="却下の理由（任意。AI が読みます）"
        submit="却下する"
        onDone={() => setMode('view')}
      />
    );
  }
  return (
    <div className="actions">
      <button
        type="button"
        className="btn primary compact"
        disabled={busy}
        aria-busy={busy}
        onClick={async () => {
          if (await run({ op: 'approve_conclusion', issue: issue.id })) offerUnconfirm(store, issue.id);
        }}
      >
        確定する
      </button>
      <button type="button" className="btn second compact" disabled={busy} onClick={() => setMode('edit')}>
        直して確定
      </button>
      <button type="button" className="btn quiet compact" disabled={busy} onClick={() => setMode('reject')}>
        却下
      </button>
    </div>
  );
}

/** 確定した結論：いつでも「確定を取り消す」（控えめなリンク。理由は任意。取り消した記録は残る） */
export function CancelConclusion({ issue }: { readonly issue: ViewIssue }) {
  const live = useLive();
  const [open, setOpen] = useState(false);
  if (!live) return null;
  if (open) {
    return (
      <RejectConclusionForm
        issue={issue}
        label="取り消す理由（任意。AI が読みます）"
        submit="確定を取り消す"
        onDone={() => setOpen(false)}
      />
    );
  }
  return (
    <div className="actions">
      <button type="button" className="btn quiet compact" onClick={() => setOpen(true)}>
        確定を取り消す
      </button>
    </div>
  );
}

/** 結論を書いて（直して）確定する（`edit_conclusion`）。案から確定したときは 5 秒「元に戻す」 */
export function ConclusionForm({
  issue,
  submit,
  onCancel,
}: {
  readonly issue: ViewIssue;
  readonly submit: string;
  readonly onCancel: () => void;
}) {
  const store = useRontenStore();
  const { busy, run } = useRun();
  const c = issue.conclusion;
  const [text, setText] = useState(c?.text ?? '');
  const [why, setWhy] = useState(c?.why ?? '');
  const [risks, setRisks] = useState(c?.risks.join('\n') ?? '');
  return (
    <form
      className="sub-form"
      aria-label="結論を直す"
      onSubmit={async (e) => {
        e.preventDefault();
        const body = text.trim();
        if (!body) return;
        const list = risks
          .split('\n')
          .map((r) => r.trim())
          .filter(Boolean);
        const wasSettled = c?.state === 'approved';
        if (await run({ op: 'edit_conclusion', issue: issue.id, text: body, why: why.trim(), risks: list })) {
          // もう確定していた結論を直したときは、案に戻す「元に戻す」は出さない（直す前の確定には戻せない）
          if (!wasSettled) offerUnconfirm(store, issue.id);
          onCancel();
        }
      }}
    >
      <label className="field">
        <span>結論（1〜2 文）</span>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <label className="field">
        <span>理由</span>
        <textarea rows={2} value={why} onChange={(e) => setWhy(e.target.value)} />
      </label>
      <label className="field">
        <span>残るリスク（1 行に 1 つ）</span>
        <textarea rows={2} value={risks} onChange={(e) => setRisks(e.target.value)} />
      </label>
      <div className="actions">
        <button type="submit" className="btn primary compact" disabled={busy || !text.trim()} aria-busy={busy}>
          {submit}
        </button>
        <button type="button" className="btn quiet compact" onClick={onCancel}>
          閉じる
        </button>
      </div>
    </form>
  );
}

/**
 * 相手に送る（いまとルームで同じ部品）：はじめは「コピー」が主ボタン。押したら「送り済みにする」が主ボタンに替わる。
 * 送り済みにしたら、5 秒「元に戻す」を出す（`unmark` の op を送る：文は `unmark_letter_sent`、単独の質問は `unmark_sent_item`）。
 * 確認のダイアログは出さない。`tone="second"` は、主ボタンを持たない所（ほかの相手の分）で、どちらも副ボタンにする。
 */
export function SendFlow({
  text,
  name,
  unmark,
  mark,
  tone = 'primary',
  compact = false,
  copyLabel = 'コピー',
  markLabel = '送り済みにする',
}: {
  /** 写す文 */
  readonly text: string;
  /** 読み上げの名前の頭（「K-0008」「発注元への文」） */
  readonly name: string;
  /** 元に戻す op（送り済みにしたものを戻す） */
  readonly unmark: readonly HumanOp[];
  /** 送り済みにする op（質問ごと・相手ごと） */
  readonly mark: readonly HumanOp[];
  readonly tone?: 'primary' | 'second';
  readonly compact?: boolean;
  readonly copyLabel?: string;
  readonly markLabel?: string;
}) {
  const store = useRontenStore();
  const { live, busy } = useRun();
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const size = compact ? ' compact' : '';
  const lead = (on: boolean) => `btn ${tone === 'primary' && on ? 'primary' : 'second'}${size}`;
  return (
    <div className="actions send-flow">
      <CopyButton
        text={text}
        label={copyLabel}
        name={`${name} をコピー`}
        className={lead(!copied)}
        onCopied={() => setCopied(true)}
      />
      {live ? (
        <button
          type="button"
          className={lead(copied)}
          disabled={busy || sending}
          aria-busy={sending}
          aria-label={`${name} を送り済みにする`}
          onClick={async () => {
            setSending(true);
            const done = await store.getState().runAll(mark);
            setSending(false);
            if (done) store.getState().offerUndo('送り済みにしました', unmark);
          }}
        >
          {markLabel}
        </button>
      ) : null}
    </div>
  );
}

/**
 * 返事を貼る・社内で決めた答えを書く（`write_reply`。返事先はこの質問に決まっている）。
 * `onDone` があれば押して開いた欄（すぐ書け、閉じられる）。無ければいつも出ている欄（未分類の社内の質問）
 */
export function ReplyForm({
  item,
  party,
  internal,
  onDone,
}: {
  readonly item: ItemId;
  readonly party: string | null;
  /** 社内の質問（「答えを書く」。いつも出ている欄は「答えを残す」） */
  readonly internal: boolean;
  readonly onDone?: () => void;
}) {
  const store = useRontenStore();
  const { busy, run } = useRun();
  const [text, setText] = useState('');
  // 欄の名前と送るボタン：押して開いた欄は、押したボタンと同じ（返事を貼る・答えを書く）。いつも出ている欄は、すること（答えを残す）
  const name = !internal ? '返事を貼る' : onDone ? '答えを書く' : '答えを残す';
  return (
    <form
      className="sub-form"
      aria-label={`${item} の${name}`}
      onSubmit={async (e) => {
        e.preventDefault();
        const body = text.trim();
        const before = store.getState().view?.intakes ?? [];
        if (body && (await run({ op: 'write_reply', item, text: body }))) {
          setText('');
          const intake = addedIntake(before, store.getState().view?.intakes ?? []);
          if (intake)
            store
              .getState()
              .offerUndo(internal ? '答えを残しました' : '返事を貼りました', [{ op: 'withdraw_reply', intake }]);
          onDone?.();
        }
      }}
    >
      <label className="field">
        <span>{internal ? '社内で決めた答え' : `${party ?? '相手'}からの返事（貼る・書く）`}</span>
        <textarea
          rows={onDone ? 4 : 2}
          // biome-ignore lint/a11y/noAutofocus: 「返事を貼る」「答えを書く」を押して開いた欄なので、そのまま書ける
          autoFocus={onDone !== undefined}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <div className="actions">
        <button type="submit" className="btn primary compact" disabled={busy || !text.trim()} aria-busy={busy}>
          {name}
        </button>
        {onDone ? (
          <button type="button" className="btn quiet compact" onClick={onDone}>
            閉じる
          </button>
        ) : null}
      </div>
    </form>
  );
}

/** 聞く相手の選ぶ欄の中身：決めない（値は空）と、確認先の候補（設定の確認先・社内・使われている確認先） */
export function PartyOptions({ view, none }: { readonly view: View; readonly none: string }) {
  return (
    <>
      <option value="">{none}</option>
      {partyChoices(view).map((p) => (
        <option key={p} value={p}>
          {p}
        </option>
      ))}
    </>
  );
}
