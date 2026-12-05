// 論点のルームの左「聞くこと」：質問 1 つ＝スレッド 1 つのカードの一覧。上に絞り込みの札（すべて・案・返事待ち・答えあり）。
// カードの頭：質問の文（2 行。下にその質問の札）・状態の札・コピー（いつでも）・主ボタン 1 つ（案：この質問で OK／未送：コピー → 送り済みにする／
// 返事待ち：返事を貼る）・「…」（直す・AI に直してもらう・別案を頼む・追加で聞く・聞かない／やっぱり聞く・削除）。
// カードを押す（ボタン以外）と開閉し、開くとスレッド：関係する決まり（未決の質問だけ）→ 送った日 → 相手の返事（原文）→ AI の注意
// → AI への依頼と答え → 返事から生まれた追加の質問。返事を貼る欄もここ。
// 並びは、いまやること順：同じ確認先の案（2 件以上）のまとまり（見出し → 左にチェックのある案のカード → 選ぶ操作）
// → 確かめる文 → 送る（未送）→ 社内で決める → 返事待ち → AI が書いている。済んだもの（答えあり・やめた）は
// 最後の「済んだ質問（n）」に畳む（「答えあり」で絞ると開く。開いているカード・AI に頼む対象は畳まない）。
// 相手に出す文は、その文に入れた質問のカードの上に文のカード。
// 削除は一覧から隠す（5 秒「元に戻す」。一覧の最後の「削除した質問」から戻せる）。最後に「＋ 質問を足す」。
// 主ボタンは 1 画面に 1 つ：先にすること（選ぶまとまり → 文 → 開いたカード → 先頭のカード）だけ塗り、ほかは枠。
import { MoreHorizontal, Plus } from 'lucide-react';
import { Fragment, type MouseEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { IssueId, ItemId } from '../../shared/ids';
import { clip } from '../../shared/labels';
import type { HumanOp, View, ViewIssue, ViewMessage } from '../../shared/model';
import { isPending } from '../../shared/sending';
import { intakePath } from '../../shared/virtual';
import { aiDoing } from '../aiTurn';
import { useAiWorking, useLive, useRonten, useRontenStore } from '../context';
import { outsideParties } from '../parties';
import { itemFlags } from '../rooms';
import {
  derivedFrom,
  inFilter,
  layoutThreads,
  questionCopyText,
  redrafting,
  THREAD_LABELS,
  type Thread,
  type ThreadFilter,
} from '../threads';
import { leftoverDrafts, sendNote } from '../timeline';
import { formatDay } from '../when';
import {
  ChooseDraftsBar,
  DraftEdit,
  PartyOptions,
  RedraftForm,
  ReplyForm,
  redraftAsked,
  redraftOf,
  SendFlow,
} from './Decide';
import { FactMini } from './Facts';
import { LetterCard } from './Letter';
import { AiNote, CopyButton, Flags, Menu, useRun, useWriting, WritingProvider } from './parts';

const FILTERS: readonly { readonly value: ThreadFilter; readonly label: string }[] = [
  { value: 'all', label: 'すべて' },
  { value: 'draft', label: '案' },
  { value: 'waiting', label: '返事待ち' },
  { value: 'answered', label: '答えあり' },
];

/** 文に入れた質問のカードの添え書き（文の状態に従う） */
const LETTER_NOTE: Partial<Record<Thread['status'], string>> = {
  letterWriting: 'に入れた（AI が文を書く）',
  letterCheck: 'に入れた：文を確かめる（上の文のカード）',
  letterUnsent: 'で送る',
  waiting: 'で送った',
  answered: 'で送った',
};

export function ThreadList({
  issue,
  view,
  leadFree,
}: {
  readonly issue: ViewIssue;
  readonly view: View;
  /** この一覧に画面の主ボタンを置いてよいか（上の結論の案が主ボタンを持つときは false） */
  readonly leadFree: boolean;
}) {
  const live = useLive();
  const opened = useRonten((s) => s.thread);
  const aiItem = useRonten((s) => s.ai.item);
  const [filter, setFilter] = useState<ThreadFilter>('all');
  // 同じ確認先の案（2 点以上）のうち、文に入れない点（既定は全部入れる）
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  // 書く欄を開いている部品（開いている間は、カードの主ボタンを枠にする：塗りはその欄の送るボタン 1 つ）
  const [writing, setWriting] = useState<ReadonlySet<string>>(new Set());
  const markWriting = useCallback(
    (key: string, on: boolean) =>
      setWriting((prev) => {
        if (prev.has(key) === on) return prev;
        const next = new Set(prev);
        if (on) next.add(key);
        else next.delete(key);
        return next;
      }),
    [],
  );
  const layout = layoutThreads(issue, view.internalParty, { filter, opened, aiItem });
  const { shown, hidden, list, bands, grouped, doing, done, letterBefore } = layout;
  const count = (f: ThreadFilter) => shown.filter((t) => inFilter(t, f)).length;
  const lead = !leadFree || !live || writing.size > 0 ? null : layout.lead;
  const toggle = (item: string) => {
    const next = new Set(off);
    if (next.has(item)) next.delete(item);
    else next.add(item);
    setOff(next);
  };

  const row = (t: Thread) => {
    const letter = letterBefore.get(t.item.id);
    return (
      <Fragment key={t.item.id}>
        {letter ? <LetterCard m={letter} issue={issue} view={view} lead={lead === `letter:${letter.letter}`} /> : null}
        <ThreadCard
          t={t}
          issue={issue}
          view={view}
          open={opened === t.item.id}
          lead={lead === `item:${t.item.id}`}
          choose={live && grouped.has(t.item.id) ? { on: !off.has(t.item.id), toggle: () => toggle(t.item.id) } : null}
        />
      </Fragment>
    );
  };

  return (
    <WritingProvider value={markWriting}>
      <section className="threads" aria-labelledby="threads-h">
        <div className="threads-head">
          <h3 id="threads-h" className="part-h">
            聞くこと（{shown.length}）
          </h3>
          <fieldset className="thread-filter">
            <legend className="sr-only">絞り込み</legend>
            {FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                className="chip"
                aria-pressed={filter === f.value}
                onClick={() => setFilter(f.value)}
              >
                {f.label}
                <span className="num chip-count">{count(f.value)}</span>
              </button>
            ))}
          </fieldset>
        </div>
        <ol className="tcards">
          {bands.map((g, i) => (
            <DraftsGroup
              key={g.items.join(',')}
              issue={issue.id}
              party={g.party}
              items={g.items}
              leftover={leftoverDrafts(issue, g.party, g.qs)}
              off={off}
              lead={lead === 'group' && i === 0}
            >
              {g.cards.map(row)}
            </DraftsGroup>
          ))}
          {doing.map(row)}
        </ol>
        {list.length === 0 ? <p className="muted small">この絞り込みに合う質問はありません。</p> : null}
        {done.length > 0 ? (
          // 札「答えあり」で絞ったときは開いて出す（絞り込みを替えたら、既定の開閉に戻す）
          <details key={filter} className="fold done" open={filter === 'answered'}>
            <summary>済んだ質問（{done.length}）</summary>
            <ol className="tcards">{done.map(row)}</ol>
          </details>
        ) : null}
        {live ? <AddQuestion issue={issue} view={view} /> : null}
        {hidden.length > 0 ? <Deleted threads={hidden} /> : null}
      </section>
    </WritingProvider>
  );
}

/**
 * 同じ確認先の案が 2 点以上のときのまとまり：見出し → その案のカード（左にチェック）→ 選ぶ操作（文を作ってもらう・別案）。
 * 操作の行は、まとまりの最後（案のカードのすぐ下）に置く。
 * 案のカードには「この質問で OK」を出さない（選んで出すのは、この 1 つのボタン）
 */
function DraftsGroup({
  issue,
  party,
  items,
  leftover,
  off,
  lead,
  children,
}: {
  readonly issue: IssueId;
  readonly party: string | null;
  readonly items: readonly ItemId[];
  /** 前に何点かを選んで文にした確認先の、残りの案か */
  readonly leftover: boolean;
  readonly off: ReadonlySet<string>;
  readonly lead: boolean;
  readonly children: ReactNode;
}) {
  const live = useLive();
  const chosen = items.filter((i) => !off.has(i));
  const who = party ?? '聞く相手は未定';
  return (
    <li className="tgroup" aria-label={`質問の案 ${who} ${items.length} 件`}>
      <p className="tgroup-head">
        <strong>
          {who}への{leftover ? '残りの案' : '質問の案'}（{items.length} 件）
        </strong>
        <span className="muted">：チェックした案で、相手に出す文を作ってもらう</span>
      </p>
      <ol className="tcards">{children}</ol>
      {live ? (
        <div className="tgroup-bar">
          <ChooseDraftsBar issue={issue} party={party} items={items} chosen={chosen} lead={lead} compact />
        </div>
      ) : null}
    </li>
  );
}

/** カードを押して開閉しない所（ボタン・入力・開いた中身。文を選んでいるときも） */
const KEEP_CLICK = 'button, a, input, select, textarea, label, form, summary, .menu, .tbody';

function ThreadCard({
  t,
  issue,
  view,
  open,
  lead,
  choose,
}: {
  readonly t: Thread;
  readonly issue: ViewIssue;
  readonly view: View;
  readonly open: boolean;
  readonly lead: boolean;
  /** 同じ確認先の案（2 点以上）の 1 つなら、文に入れるかのチェック */
  readonly choose: { readonly on: boolean; readonly toggle: () => void } | null;
}) {
  const store = useRontenStore();
  const { live, busy, run } = useRun();
  const [mode, setMode] = useState<'none' | 'edit' | 'redraft' | 'followup' | 'reply'>('none');
  useWriting(`card:${t.item.id}`, mode !== 'none');
  const ref = useRef<HTMLLIElement>(null);
  const id = t.item.id;
  const pending = isPending(t.item.status);
  const active = useAiWorking(issue.id);
  // 送る前の AI の注意（送る前のものだけ。ボタンの上に出す）
  const preNote = t.status === 'unsent' && t.q ? sendNote(issue, [id], t.q.at) : null;
  // 別案を AI に頼んで、まだ答えが無い（AI に頼む欄の依頼。まとまりで頼んだ別案も）
  const asked = redraftAsked(view, id);
  const rejected = redrafting(t);
  // 文で送った質問への返事は、文のカードの「この文への返事を貼る」に（質問だけに貼るのは「…」から）
  const inLetter = t.item.letter !== null;
  // 聞く相手を選ぶ欄（出すなら「だれ待ち不明」の札は出さない）
  const pickParty = live && t.item.party === null && pending && t.status !== 'writing';
  // この質問の札（題の下に。狭い幅でも題を縮めない）
  const flags = itemFlags(t.item, pickParty);
  // ほかの所（いまのカード・札・追加の質問）から開いたら、見える所まで動かす
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [open]);

  const tone = lead ? 'btn primary compact' : 'btn second compact';
  const reply = () => {
    store.getState().showThread(id);
    setMode('reply');
  };
  const remove = async () => {
    // 「元に戻す」は削除を外すだけ（削除で「やめた」にした質問は、shared が送ったかどうかで返事待ち・未決に戻す）
    if (await run({ op: 'hide_item', item: id, hidden: true })) {
      store.getState().offerUndo('質問を削除しました', [{ op: 'hide_item', item: id, hidden: false }]);
    }
  };

  const primary =
    t.status === 'draft' ? (
      choose ? null : (
        <button
          type="button"
          className={tone}
          disabled={busy}
          onClick={() => void run({ op: 'approve_draft', item: id })}
        >
          {rejected ? 'この案のまま OK' : 'この質問で OK'}
        </button>
      )
    ) : t.status === 'unsent' && t.item.party !== null ? (
      <SendFlow
        text={questionCopyText(t)}
        name={id}
        mark={[{ op: 'mark_sent_item', item: id }]}
        unmark={[{ op: 'unmark_sent_item', item: id }]}
        tone={lead ? 'primary' : 'second'}
        compact
      />
    ) : t.status === 'internal' ? (
      <button type="button" className={tone} aria-label={`${id} の答えを書く`} onClick={reply}>
        答えを書く
      </button>
    ) : t.status === 'waiting' && !inLetter ? (
      <button type="button" className={tone} aria-label={`${id} の返事を貼る`} onClick={reply}>
        返事を貼る
      </button>
    ) : null;

  const editable = t.status === 'draft' || t.status === 'unsent';
  // 自分で直す・別案・AI に直してもらう｜追加で聞く｜聞かない・削除 の順。送ったあとは「AI に頼む（この質問）」
  const choices = [
    ...(editable
      ? [
          { key: 'edit', label: '直す', onSelect: () => setMode('edit') },
          { key: 'redraft', label: '別案を頼む', onSelect: () => setMode('redraft') },
        ]
      : []),
    {
      key: 'ai',
      label: editable ? 'AI に直してもらう' : 'AI に頼む（この質問）',
      onSelect: () => store.getState().openAi({ all: false, item: id }),
    },
    ...(t.status === 'waiting' && inLetter
      ? [{ key: 'reply', label: 'この質問だけに返事を貼る', onSelect: reply }]
      : []),
    { key: 'followup', label: '追加で聞く', onSelect: () => setMode('followup') },
    pending
      ? {
          key: 'drop',
          label: '聞かない',
          onSelect: () => void run({ op: 'set_item_status', item: id, status: 'dropped' }),
        }
      : t.status === 'dropped'
        ? {
            key: 'reopen',
            label: 'やっぱり聞く',
            onSelect: () => void run({ op: 'set_item_status', item: id, status: 'open' }),
          }
        : null,
    { key: 'hide', label: '削除', onSelect: () => void remove() },
  ].flatMap((c) => (c ? [c] : []));

  const toggleOpen = () => store.getState().showThread(open ? null : id);
  // カードのボタン以外の所を押しても開閉する（キーボードでは題のボタンで）
  const onCardClick = (e: MouseEvent<HTMLLIElement>) => {
    if (!(e.target instanceof Element) || e.target.closest(KEEP_CLICK)) return;
    if (window.getSelection()?.toString()) return;
    toggleOpen();
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: キーボードでは題のボタン（aria-expanded）で開閉する。ここはマウスの的を広げるだけ
    <li
      ref={ref}
      className="tcard"
      data-status={t.status}
      data-open={open ? '' : undefined}
      aria-label={`質問 ${id}`}
      onClick={onCardClick}
    >
      <div className="tcard-head">
        {choose ? (
          <label className="tcard-check">
            <input type="checkbox" checked={choose.on} onChange={choose.toggle} aria-label={`${id} を入れる`} />
          </label>
        ) : null}
        <button
          type="button"
          className="tcard-title"
          aria-expanded={open}
          aria-label={`${clip(t.text, 40)}（${THREAD_LABELS[t.status]}）`}
          onClick={toggleOpen}
        >
          <span className="tcard-text">{t.text}</span>
        </button>
        <div className="tcard-side">
          <span className="tstate" data-status={t.status}>
            {THREAD_LABELS[t.status]}
          </span>
          <CopyButton
            text={questionCopyText(t)}
            label={`${id} の質問をコピー`}
            className="icon-btn tcard-copy"
            iconOnly
          />
          {live ? (
            <Menu
              label={`${id} の操作`}
              className="icon-btn"
              button={<MoreHorizontal className="ic-s" aria-hidden="true" />}
              choices={choices}
            />
          ) : null}
        </div>
      </div>
      {flags.length > 0 ? (
        <p className="tcard-note">
          <Flags types={flags} />
        </p>
      ) : null}
      {t.item.letter ? (
        <p className="small muted tcard-note">
          文 <span className="num">{t.item.letter}</span> {LETTER_NOTE[t.status] ?? 'に入れた'}
        </p>
      ) : null}
      {t.status === 'waiting' && view.todo.some((x) => x.kind === 'nudge' && x.item === id) ? (
        <p className="small waiting tcard-note">返事が遅れています（もう一度送るなら、コピー）</p>
      ) : null}
      {t.status === 'dropped' ? <p className="small muted tcard-note">聞かないことにしました</p> : null}
      {rejected ? (
        <p className="small muted tcard-note">別案を頼みました：{t.item.draft?.reason ?? '（理由なし）'}</p>
      ) : null}
      {asked ? (
        <p className="small muted tcard-note">別案を頼んでいます（{aiDoing(active, 'AI が作業中', '別案を書く')}）</p>
      ) : null}
      {t.status === 'writing' ? (
        <p className="small muted tcard-note">{aiDoing(active, 'AI が質問の文を書いています', '質問の文を書く')}</p>
      ) : null}
      {pickParty ? <PartyPick item={id} view={view} /> : null}
      {preNote && mode === 'none' ? <AiNote title="送る前に（AI）" text={preNote} view={view} /> : null}
      {live && primary && mode === 'none' ? <div className="tcard-actions">{primary}</div> : null}
      {mode === 'edit' ? (
        <DraftEdit
          item={id}
          text={t.text}
          submit={choose ? '直して入れる' : '直して OK'}
          onDone={() => setMode('none')}
        />
      ) : null}
      {mode === 'redraft' ? (
        <RedraftForm toOp={(note) => redraftOf.item(id, note)} onDone={() => setMode('none')} />
      ) : null}
      {mode === 'followup' ? (
        <FollowupForm issue={issue} view={view} about={id} onDone={() => setMode('none')} />
      ) : null}
      {open ? <ThreadBody t={t} issue={issue} view={view} /> : null}
      {mode === 'reply' ? (
        <ReplyForm item={id} party={t.item.party} internal={t.status === 'internal'} onDone={() => setMode('none')} />
      ) : null}
    </li>
  );
}

/**
 * 開いたカードの中：関係する決まり（未決の質問。短い箇条）→ 送った日 → 相手の返事 → AI の注意 → この質問について AI に頼んだことと答え → 追加の質問。
 * 返事はこの質問の回答（`answers`）から出す：文への返事から振り分けた回答は timeline の reply にならないため。
 * 回答 1 件に 1 行（timeline の reply は同じ回答の ID で、出どころ・日時を補うだけ）
 */
function ThreadBody({ t, issue, view }: { readonly t: Thread; readonly issue: ViewIssue; readonly view: View }) {
  const store = useRontenStore();
  const active = useAiWorking(issue.id);
  const id = t.item.id;
  const replyOf = new Map(
    issue.timeline.flatMap((m) => (m.kind === 'reply' && m.item === id ? [[m.answer, m] as const] : [])),
  );
  // 文への返事（取り込み）から振り分けた回答は、どの文への返事か
  const letterOf = new Map(
    issue.timeline.flatMap((m) => (m.kind === 'letter_reply' ? [[intakePath(m.intake), m.letter] as const] : [])),
  );
  // 回答があるのに未決のまま＝答えになっていない回答（質問は返事待ちのまま）
  const unsettled = isPending(t.item.status);
  const notes = issue.timeline.filter(
    (m): m is Extract<ViewMessage, { kind: 'message' }> => m.kind === 'message' && m.item === id,
  );
  const asks = view.requests.filter((r) => r.item === id);
  const derived = derivedFrom(issue, t.item);
  const sentAt = t.q?.sentAt ?? t.item.askedAt;
  const empty = !sentAt && t.item.answers.length + notes.length + asks.length + derived.length === 0;
  const related = t.item.relatedFacts.flatMap((id) => view.facts.find((f) => f.id === id) ?? []);
  return (
    <div className="tbody">
      {t.q && t.q.about !== t.text ? <p className="small muted pre">ねらい：{t.q.about}</p> : null}
      <FactMini facts={related} title="関係する決まり" meta />
      {empty ? <p className="small muted">まだやり取りはありません。</p> : null}
      <ol className="tlog">
        {sentAt ? (
          <li className="tlog-sent small">
            ✓ 送った <span className="num">{formatDay(sentAt)}</span>
            {t.item.letter ? `（文 ${t.item.letter}）` : ''}
          </li>
        ) : null}
        {t.item.answers.map((a) => {
          const reply = replyOf.get(a.id);
          const letter = a.evidence ? letterOf.get(a.evidence.path) : undefined;
          const source = reply?.source ?? null;
          return (
            <li key={a.id} className="tlog-reply" aria-label={`返事 ${a.id}`}>
              <p className="small muted">
                {a.from ?? '相手'}・<span className="num">{formatDay(reply?.at ?? a.recorded)}</span>
                {source ? `・${source}` : ''}
                {letter ? `・文 ${letter} への返事から` : ''}
              </p>
              <p className="pre">{a.text}</p>
              {unsettled ? <p className="small warn-text">答えになっていない（返事待ちのまま）</p> : null}
            </li>
          );
        })}
        {notes.map((n) => (
          <li key={`${n.at}:${n.text}`}>
            <AiNote title="AI" text={n.text} view={view} />
          </li>
        ))}
        {asks.map((r) => (
          <li key={r.id} className="tlog-ask small" aria-label={`AI への依頼 ${r.id}`}>
            <p>
              <span className="muted">AI に頼んだ・</span>
              <span className="num muted">{formatDay(r.at)}</span>：{r.text}
            </p>
            <p className={r.answer ? 'pre' : 'muted'}>
              {r.answer ? `AI：${r.answer.text}` : aiDoing(active, 'AI が作業中', '依頼に応える')}
            </p>
          </li>
        ))}
        {derived.map((d) => (
          <li key={d.id}>
            <button type="button" className="jump small" onClick={() => store.getState().showThread(d.id)}>
              追加の質問：{clip(d.text, 40)}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** 追加で聞く（`ask_followup`）。`about` を渡すとその質問への追加、無ければこの論点への新しい質問（確認先を選ぶ） */
function FollowupForm({
  issue,
  view,
  about,
  onDone,
}: {
  readonly issue: ViewIssue;
  readonly view: View;
  readonly about: ViewIssue['items'][number]['id'] | null;
  readonly onDone: () => void;
}) {
  const { busy, run } = useRun();
  const [text, setText] = useState('');
  const outside = outsideParties(view);
  const [party, setParty] = useState(outside.length === 1 ? (outside[0] ?? '') : '');
  return (
    <form
      className="sub-form"
      aria-label={about ? `${about} に追加で聞く` : '質問を足す'}
      onSubmit={async (e) => {
        e.preventDefault();
        const body = text.trim();
        if (!body) return;
        const op: HumanOp = about
          ? { op: 'ask_followup', issue: issue.id, text: body, item: about }
          : { op: 'ask_followup', issue: issue.id, text: body, ...(party ? { party } : {}) };
        if (await run(op)) {
          setText('');
          onDone();
        }
      }}
    >
      <label className="field">
        <span>{about ? '追加で聞くこと' : '聞くこと'}</span>
        {/* biome-ignore lint/a11y/noAutofocus: 押して開いた欄なので、そのまま書ける */}
        <textarea rows={3} autoFocus value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {about ? null : (
        <label className="pick">
          <span className="pick-label">聞く相手</span>
          <select aria-label="聞く相手" value={party} onChange={(e) => setParty(e.target.value)}>
            <PartyOptions view={view} none="あとで決める" />
          </select>
        </label>
      )}
      <div className="actions">
        <button type="submit" className="btn primary" disabled={busy || !text.trim()} aria-busy={busy}>
          {about ? '追加で聞く' : '質問を足す'}
        </button>
        <button type="button" className="btn quiet" onClick={onDone}>
          閉じる
        </button>
      </div>
    </form>
  );
}

/** 一覧の最後の「＋ 質問を足す」 */
function AddQuestion({ issue, view }: { readonly issue: ViewIssue; readonly view: View }) {
  const [open, setOpen] = useState(false);
  useWriting('add-question', open);
  if (open) return <FollowupForm issue={issue} view={view} about={null} onDone={() => setOpen(false)} />;
  return (
    <button type="button" className="btn quiet add-question" onClick={() => setOpen(true)}>
      <Plus className="ic-s" aria-hidden="true" />
      質問を足す
    </button>
  );
}

/** 削除した質問（畳んで出す。「元に戻す」は削除を外す：削除で「やめた」にした質問は、shared が返事待ち・未決に戻す） */
function Deleted({ threads }: { readonly threads: readonly Thread[] }) {
  const { live, busy, run } = useRun();
  return (
    <details className="fold deleted">
      <summary>削除した質問（{threads.length}）</summary>
      <ul className="deleted-list">
        {threads.map((t) => (
          <li key={t.item.id}>
            <span className="deleted-text">{clip(t.text, 60)}</span>
            {live ? (
              <button
                type="button"
                className="btn quiet compact"
                aria-label={`${t.item.id} を元に戻す`}
                disabled={busy}
                onClick={() => void run({ op: 'hide_item', item: t.item.id, hidden: false })}
              >
                元に戻す
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** だれに聞くか（`set_item_party`。設定の確認先と社内） */
function PartyPick({ item, view }: { readonly item: ViewIssue['items'][number]['id']; readonly view: View }) {
  const { busy, run } = useRun();
  const [party, setParty] = useState('');
  return (
    <form
      className="state-line"
      onSubmit={(e) => {
        e.preventDefault();
        if (party) void run({ op: 'set_item_party', item, party });
      }}
    >
      <label className="pick">
        <span className="pick-label">聞く相手</span>
        <select aria-label={`${item} の聞く相手`} value={party} onChange={(e) => setParty(e.target.value)}>
          <PartyOptions view={view} none="あとで決める" />
        </select>
      </label>
      <button type="submit" className="btn second compact" disabled={busy || !party} aria-busy={busy}>
        決める
      </button>
    </form>
  );
}
