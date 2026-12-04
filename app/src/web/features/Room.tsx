// 論点のルーム：上に固定の 1 行（題・だれの番・次の一手・「詳しく」「直す」）と確定した結論の 1 行、
// 中にやり取り（中央の列。吹き出しは「だれ・札・時刻」の 1 行と本文の 2 層。新しいものが来たら下へ）、下に入力欄（閉じた形は 1 行）。
// 吹き出しの向き：こちらの質問・文は右、相手の返事は左、AI とあなた（メモ・頼みごと）は列の幅いっぱい。だれかは文字で示す（色だけに頼らない）。
// 吹き出しの中で決める：質問の案（1 点：OK・直す・別案・聞かない／n 点：選んで文を作ってもらう）・相手に出す文（Letter）・
// 未送の単独の質問（送る前の AI の注意 → コピー → 送り済みにする）・だれに聞くか・結論の案。経緯・根拠・関係・直すは右のシート（RoomEdit）。
// 文への返事は左の吹き出しに、AI が振り分けた「解決」と「まだ」の点を添える。
// 質問の札を押すと、その質問のやり取り（質問・返事・その質問を入れた文と、その文への返事）だけに絞る。
import { ArrowDown, ArrowLeft, ArrowUpRight, Bot, MessageSquare, Pencil, User, X } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { questionLine } from '../../shared/export';
import { clip } from '../../shared/labels';
import { unansweredAsks } from '../../shared/memos';
import type { View, ViewIssue, ViewMessage } from '../../shared/model';
import { isPending } from '../../shared/sending';
import { useAiActive, useLive, useRonten, useRontenStore } from '../context';
import {
  aiDoing,
  formatAt,
  formatDay,
  groupTimeline,
  inThread,
  leftoverDrafts,
  partyChoices,
  roomProgress,
  sendNote,
  type TimelineEntry,
} from '../derive';
import { Composer } from './Composer';
import {
  CancelConclusion,
  ConclusionActions,
  DraftActions,
  DraftsChooser,
  RedraftForm,
  RequestConclusion,
  SendFlow,
} from './Decide';
import { LetterActions, LetterPoints, LetterText } from './Letter';
import { AiNote, Clamp, CopyButton, LinkedText, ThreadTag, TurnMark, useRun } from './parts';
import { RoomSheet, type SheetTab } from './RoomEdit';

type Question = Extract<ViewMessage, { kind: 'question' }>;

/** 吹き出しが決めるのに使う、ルームの外の値 */
interface BubbleContext {
  readonly view: View;
  readonly issue: ViewIssue;
  /** 送ってから日が過ぎても返事が無い質問（催促） */
  readonly late: ReadonlySet<string>;
  /** AI が実際に動いているか（進行形の言葉はこのときだけ） */
  readonly active: boolean;
}

/** 末尾から、この幅（px）までなら「末尾にいる」（新しいやり取りが来たら、そのまま末尾へ） */
const END_SLACK = 48;

export function Room({ issue, view }: { readonly issue: ViewIssue; readonly view: View }) {
  const live = useLive();
  const active = useAiActive();
  const store = useRontenStore();
  const thread = useRonten((s) => s.thread);
  const [sheet, setSheet] = useState<SheetTab | null>(null);
  const log = useRef<HTMLElement>(null);
  // 読んでいる位置：末尾にいるか・見た数・まだ見ていない新しいやり取りの数
  const atEnd = useRef(true);
  const seen = useRef(issue.timeline.length);
  const [unseen, setUnseen] = useState(0);
  const saving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<{ readonly id: string; readonly top: number | null } | null>(null);
  // 絞るときは、その質問を入れた文と、その文への返事も出す
  const letters = new Set(
    issue.timeline.flatMap((m) =>
      m.kind === 'letter' && thread && m.points.some((p) => p.item === thread) ? [m.letter] : [],
    ),
  );
  const shown = thread ? issue.timeline.filter((m) => inThread(m, thread, letters)) : issue.timeline;
  // AI がまだ答えていない問い（「答え待ち」を出す）
  const asking = new Set(unansweredAsks(issue.memos).map((m) => m.id));
  const threadAbout = issue.items.find((i) => i.id === thread)?.text ?? '';
  // 同じ確認先の質問の案（2 点以上）は、1 つにまとめて「選んで文を作ってもらう」
  const entries = groupTimeline(shown);
  const ctx: BubbleContext = {
    view,
    issue,
    late: new Set(view.todo.flatMap((t) => (t.kind === 'nudge' && t.item ? [t.item] : []))),
    active,
  };

  const toEnd = () => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
    atEnd.current = true;
    setUnseen(0);
  };

  // 読んでいる位置を覚える（スクロールが止まってから、か論点を離れるとき。末尾にいれば「末尾」）
  const flush = () => {
    clearTimeout(saving.current);
    const p = pending.current;
    pending.current = null;
    if (p) store.getState().setScroll(p.id, p.top);
  };

  // 開いたとき：前に読んでいた位置へ（初めて・末尾にいたなら末尾）。絞りを変えたら末尾
  // biome-ignore lint/correctness/useExhaustiveDependencies: 開いた論点と絞りが変わったときだけ動かす
  useLayoutEffect(() => {
    const el = log.current;
    seen.current = issue.timeline.length;
    setUnseen(0);
    if (el) {
      const top = thread ? null : store.getState().scrollOf(issue.id);
      el.scrollTop = top ?? el.scrollHeight;
      atEnd.current = top === null;
    }
    return flush;
  }, [issue.id, thread]);

  // 新しいやり取りが来たとき：末尾にいれば末尾へ。読み返している間は動かさず「新しいやり取り（n）」を出す
  // biome-ignore lint/correctness/useExhaustiveDependencies: 数が変わったときだけ動かす
  useEffect(() => {
    const added = issue.timeline.length - seen.current;
    seen.current = issue.timeline.length;
    if (added <= 0) return;
    if (atEnd.current) toEnd();
    else setUnseen((n) => n + added);
  }, [issue.timeline.length]);

  const onScroll = () => {
    const el = log.current;
    if (!el) return;
    atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight <= END_SLACK;
    if (atEnd.current) setUnseen(0);
    if (thread) return;
    pending.current = { id: issue.id, top: atEnd.current ? null : el.scrollTop };
    clearTimeout(saving.current);
    saving.current = setTimeout(flush, 300);
  };

  return (
    <article className="room" aria-labelledby="room-title">
      <RoomHead issue={issue} onSheet={setSheet} />

      <section ref={log} className="room-log" aria-label="やり取り" onScroll={onScroll}>
        {thread ? (
          <p className="thread-bar">
            <span>「{clip(threadAbout, 24)}」のやり取りだけを表示中</span>
            <button type="button" className="btn quiet" onClick={() => store.getState().showThread(null)}>
              <X className="ic-s" aria-hidden="true" />
              全部に戻す
            </button>
          </p>
        ) : null}
        {shown.length === 0 ? <p className="muted room-empty">まだやり取りはありません。</p> : null}
        <ol className="bubbles">
          {entries.map((e, i) => {
            const side = e.kind === 'one' ? e.m.side : 'us';
            const prev = entries[i - 1];
            const cont = prev !== undefined && (prev.kind === 'one' ? prev.m.side : 'us') === side;
            return e.kind === 'one' ? (
              <Bubble
                key={messageKey(e.m, i)}
                m={e.m}
                ctx={ctx}
                cont={cont}
                waiting={e.m.kind === 'memo' && asking.has(e.m.memo)}
              />
            ) : (
              <GroupBubble key={`${e.kind}:${e.qs.map((q) => q.item).join(',')}`} entry={e} ctx={ctx} cont={cont} />
            );
          })}
        </ol>
        {unseen > 0 ? (
          <button type="button" className="btn second compact new-below" onClick={toEnd}>
            新しいやり取り（{unseen}）
            <ArrowDown className="ic-s" aria-hidden="true" />
          </button>
        ) : null}
      </section>

      {live ? <Composer key={issue.id} issue={issue} view={view} /> : null}
      {sheet ? <RoomSheet issue={issue} view={view} tab={sheet} onClose={() => setSheet(null)} /> : null}
    </article>
  );
}

/**
 * ルームの頭：1 行（← ・題・だれの番・次の一手・「結論の案を頼む」・詳しく・直す）と、確定した結論の 1 行（続きで全文）
 */
function RoomHead({ issue, onSheet }: { readonly issue: ViewIssue; readonly onSheet: (tab: SheetTab) => void }) {
  const store = useRontenStore();
  const live = useLive();
  const pinned = issue.conclusion?.state === 'approved' ? issue.conclusion.text : null;
  return (
    <header className="room-head">
      <div className="room-line">
        <button
          type="button"
          className="icon-btn room-back"
          aria-label="一覧へ"
          title="一覧へ"
          onClick={() => store.getState().back()}
        >
          <ArrowLeft className="ic" aria-hidden="true" />
        </button>
        <h2 id="room-title" className="room-title">
          {issue.title}
        </h2>
        <TurnMark turn={issue.turn} />
        <p className="room-next" title={roomProgress(issue)}>
          次：{issue.next}
        </p>
        <div className="room-tools">
          <span className="room-ask">
            <RequestConclusion issue={issue} />
          </span>
          <button type="button" className="btn quiet compact" onClick={() => onSheet('about')}>
            詳しく
          </button>
          {live ? (
            <button type="button" className="btn quiet compact room-edit-btn" onClick={() => onSheet('edit')}>
              <Pencil className="ic-s" aria-hidden="true" />
              直す
            </button>
          ) : null}
        </div>
      </div>
      {pinned ? <Clamp className="room-pinned" text={`結論（確定）：${pinned}`} lines={1} /> : null}
    </header>
  );
}

function messageKey(m: ViewMessage, i: number): string {
  switch (m.kind) {
    case 'question':
      return `q:${m.item}`;
    case 'reply':
      return `r:${m.answer}`;
    case 'memo':
      return `m:${m.memo}`;
    case 'letter':
      return `l:${m.letter}`;
    case 'letter_reply':
      return `lr:${m.intake}`;
    default:
      // 決まったこと・結論・頼みごと・メッセージは ID を持たない：時刻と並びの位置で区別する
      return `${m.kind}:${m.at}:${i}`;
  }
}

const CONCLUSION_LABEL: Readonly<Record<'proposed' | 'approved' | 'rejected', string>> = {
  proposed: '結論の案',
  approved: '結論（確定）',
  rejected: '却下した結論',
};

function Bubble({
  m,
  ctx,
  cont,
  waiting,
}: {
  readonly m: ViewMessage;
  readonly ctx: BubbleContext;
  /** 前と同じ話し手が続く（間を詰める） */
  readonly cont: boolean;
  readonly waiting: boolean;
}) {
  switch (m.kind) {
    case 'question':
      return (
        <Frame
          m={m}
          cont={cont}
          label={`こちらの質問 ${m.item}`}
          who={<Who icon="us" text={`あなた → ${m.party ?? '聞く相手は未定'}`} />}
          tag={<ThreadTag item={m.item} about={m.about} />}
        >
          <p className={`bubble-text pre${m.state === 'rejected' && isPending(m.itemStatus) ? ' old-text' : ''}`}>
            {m.text}
          </p>
          {m.about !== m.text ? <Clamp className="small muted" text={`ねらい：${m.about}`} /> : null}
          <QuestionState m={m} ctx={ctx} />
        </Frame>
      );
    case 'reply':
      return (
        <Frame
          m={m}
          cont={cont}
          label={`返事 ${m.answer}`}
          who={<Who icon="them" text={m.from ?? '相手'} />}
          tag={<ThreadTag item={m.item} about={m.about} />}
        >
          <p className="bubble-text pre">{m.text}</p>
          <p className="bubble-foot">
            {m.via === 'reply' ? <span>画面で入力</span> : m.source ? <span>{m.source}</span> : null}
            {!m.explored ? <span>・AI がまだ読んでいない</span> : null}
          </p>
        </Frame>
      );
    case 'memo':
      return (
        <Frame
          m={m}
          cont={cont}
          label={`メモ ${m.memo}`}
          who={
            <Who
              icon={m.side}
              text={m.side === 'ai' ? 'AI' : m.memoKind === 'ask' ? 'あなた・AI に聞いた' : 'あなた・メモ'}
            />
          }
        >
          <p className="bubble-text pre">{m.text}</p>
          {waiting ? <p className="small waiting">答え待ち</p> : null}
        </Frame>
      );
    case 'decided':
      return (
        <Frame m={m} cont={cont} label="決まったこと" who={<Who icon="ai" text="AI・決まったこと" />}>
          <p className="bubble-text pre">{m.text}</p>
        </Frame>
      );
    case 'conclusion':
      return (
        <Frame
          m={m}
          cont={cont}
          label={CONCLUSION_LABEL[m.state]}
          who={
            m.state === 'approved' ? (
              <Who icon="me" text="あなたが確定" />
            ) : (
              <Who icon="ai" text={m.state === 'proposed' ? 'AI・結論の案' : '却下した結論'} />
            )
          }
        >
          <p className="bubble-text conclusion-text pre">{m.text}</p>
          {m.why ? <p className="small pre">理由：{m.why}</p> : null}
          {m.risks.length > 0 ? (
            <ul className="risk-list small">
              {m.risks.map((r) => (
                <li key={r} className="pre">
                  {r}
                </li>
              ))}
            </ul>
          ) : null}
          {m.state === 'proposed' ? <ConclusionActions issue={ctx.issue} /> : null}
          {m.state === 'approved' &&
          ctx.issue.conclusion?.state === 'approved' &&
          ctx.issue.timeline.findLast((x) => x.kind === 'conclusion') === m ? (
            <CancelConclusion issue={ctx.issue} />
          ) : null}
          {m.state === 'rejected' && m.reason ? <p className="small muted pre">却下の理由：{m.reason}</p> : null}
        </Frame>
      );
    case 'request':
      return (
        <Frame m={m} cont={cont} label="結論の依頼" who={<Who icon="me" text="あなた" />}>
          <p className="bubble-text">結論の案を頼みました。</p>
        </Frame>
      );
    case 'message':
      return (
        <Frame m={m} cont={cont} label="AI のメッセージ" who={<Who icon="ai" text="AI" />}>
          <LinkedText view={ctx.view} text={m.text} className="bubble-text pre" />
        </Frame>
      );
    case 'letter':
      return (
        <Frame
          m={m}
          cont={cont}
          label={`相手に出す文 ${m.letter}`}
          who={<Who icon="us" text={`あなた → ${m.party}・文（${m.points.length} 点）`} />}
        >
          <LetterText m={m} />
          <LetterPoints m={m} />
          <LetterActions m={m} issue={ctx.issue} view={ctx.view} />
        </Frame>
      );
    case 'letter_reply': {
      const letter = ctx.issue.timeline.find(
        (x): x is Extract<ViewMessage, { kind: 'letter' }> => x.kind === 'letter' && x.letter === m.letter,
      );
      const solved = new Set(m.resolved.map((r) => r.item));
      const rest = letter?.points.filter((p) => !p.answered && !solved.has(p.item)) ?? [];
      return (
        <Frame
          m={m}
          cont={cont}
          label={`文への返事 ${m.intake}`}
          who={<Who icon="them" text={`${m.from}・文への返事`} />}
        >
          <p className="bubble-text pre">{m.text}</p>
          {!m.read ? (
            <p className="bubble-foot">{aiDoing(ctx.active, 'AI が振り分け中', 'どの点の答えかを振り分ける')}</p>
          ) : (
            <>
              {m.resolved.length > 0 ? (
                <p className="point-line">
                  <span className="small muted">解決：</span>
                  {m.resolved.map((r) => (
                    <ThreadTag key={r.item} item={r.item} about={r.about} mark="✓" />
                  ))}
                </p>
              ) : null}
              {rest.length > 0 ? (
                <p className="point-line">
                  <span className="small muted">まだ：</span>
                  {rest.map((p) => (
                    <ThreadTag key={p.item} item={p.item} about={p.about} mark="○" />
                  ))}
                </p>
              ) : null}
            </>
          )}
        </Frame>
      );
    }
  }
}

function Frame({
  m,
  cont,
  label,
  who,
  tag,
  children,
}: {
  /** 吹き出しの向き・種類・時刻（1 件のやり取りか、質問のまとまり） */
  readonly m: { readonly at: string; readonly side: ViewMessage['side']; readonly kind: string };
  readonly cont: boolean;
  readonly label: string;
  readonly who: ReactNode;
  readonly tag?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <li className="bubble" data-side={m.side} data-kind={m.kind} data-cont={cont ? '' : undefined} aria-label={label}>
      <p className="bubble-meta">
        {who}
        {tag}
        <span className="num bubble-time" title={formatAt(m.at)}>
          {formatDay(m.at)}
        </span>
      </p>
      <div className="bubble-body">{children}</div>
    </li>
  );
}

const WHO_ICON = { us: ArrowUpRight, them: MessageSquare, ai: Bot, me: User } as const;

function Who({ icon, text }: { readonly icon: keyof typeof WHO_ICON; readonly text: string }) {
  const Icon = WHO_ICON[icon];
  return (
    <span className="who">
      <Icon className="ic-s" aria-hidden="true" />
      {text}
    </span>
  );
}

function QuestionState({ m, ctx }: { readonly m: Question; readonly ctx: BubbleContext }) {
  const live = useLive();
  const store = useRontenStore();
  const open = isPending(m.itemStatus);
  // 聞く相手が決まっていない未決の質問は、まず「だれに聞くか」
  const pick = open && m.party === null && m.state !== 'rejected' ? <PartyPick m={m} view={ctx.view} /> : null;
  // 取り下げた・決着した質問は、送る前の案のボタンを出さない（案が残っていても、もう決める物ではない）
  if (!open && m.state !== 'sent') return <ClosedQuestion m={m} />;
  switch (m.state) {
    case 'todo':
      // AI が質問の文を書く：未決で、相手に聞く質問だけ（社内で決める質問・決着した質問には書かない）
      return (
        <>
          {open && m.party !== ctx.view.internalParty ? (
            <p className="small muted">{aiDoing(ctx.active, 'AI が質問の文を書いています', '質問の文を書く')}</p>
          ) : null}
          {pick}
        </>
      );
    case 'proposed':
      return (
        <>
          <DraftActions issue={ctx.issue.id} item={m.item} text={m.text} />
          {pick}
        </>
      );
    case 'approved':
      return pick ?? <SendQuestion m={m} ctx={ctx} />;
    case 'sent':
      return (
        <>
          <p className="state-mark">✓ 送った{m.sentAt ? ` ${formatDay(m.sentAt)}` : ''}</p>
          {open && ctx.late.has(m.item) ? (
            <div className="state-line">
              <span className="small warn-text">返事が遅れています</span>
              <CopyButton
                text={questionLine(m.text, m.item, m.ext)}
                label="もう一度コピー"
                name={`${m.item} をもう一度コピー`}
                className="btn second compact"
              />
            </div>
          ) : null}
          {live && open ? (
            <div className="actions">
              <button
                type="button"
                className="btn second compact"
                aria-label={`${m.item} への返事を書く`}
                onClick={() => store.getState().setReplyTo({ issue: ctx.issue.id, id: m.item })}
              >
                返事を書く
              </button>
            </div>
          ) : null}
        </>
      );
    case 'rejected':
      // 未決のまま案を戻した：別案を頼んだ（AI が書き直す）
      return (
        <p className="state-mark">
          別案を頼みました：{ctx.issue.items.find((i) => i.id === m.item)?.draft?.reason ?? '（理由なし）'}。
          {aiDoing(ctx.active, 'AI が書き直し中です', '書き直す')}
        </p>
      );
  }
}

/** 送る前の AI の注意（その質問に向いたもの） */
function SendNotes({ q, ctx }: { readonly q: Question; readonly ctx: BubbleContext }) {
  const note = sendNote(ctx.issue, [q.item], q.at);
  return note ? <AiNote title="送る前に（AI）" text={note} view={ctx.view} /> : null;
}

/** OK 済みで未送の単独の質問：送る前の AI の注意 → コピー → 送り済みにする・別案を頼む。社内の質問は送らない（答えは下の欄に） */
function SendQuestion({ m, ctx }: { readonly m: Question; readonly ctx: BubbleContext }) {
  const live = useLive();
  const [redraft, setRedraft] = useState(false);
  if (m.party === ctx.view.internalParty) {
    return <p className="state-mark">社内で決めます。決めた答えは、下の欄に書いてください。</p>;
  }
  return (
    <>
      <p className="state-mark">まだ送っていない</p>
      <SendNotes q={m} ctx={ctx} />
      {redraft ? (
        <RedraftForm
          toOp={(note) => ({ op: 'ask_redraft', issue: ctx.issue.id, items: [m.item], note })}
          onDone={() => setRedraft(false)}
        />
      ) : (
        <div className="state-line">
          <SendFlow
            text={questionLine(m.text, m.item, m.ext)}
            name={m.item}
            mark={[{ op: 'mark_sent_item', item: m.item }]}
            unmark={[{ op: 'unmark_sent_item', item: m.item }]}
            compact
          />
          {live ? (
            <button type="button" className="btn second compact" onClick={() => setRedraft(true)}>
              別案を頼む
            </button>
          ) : null}
        </div>
      )}
    </>
  );
}

/**
 * 同じ確認先の質問の案（n 点）：採る点を選んで、AI に相手に出す文を作ってもらう。各点の札は残す。
 * 選ばなかった点は案のまま残る（「残りの案」。あとで選ぶか、1 点ずつ「聞かない」）
 */
function GroupBubble({
  entry,
  ctx,
  cont,
}: {
  readonly entry: Extract<TimelineEntry, { kind: 'drafts' }>;
  readonly ctx: BubbleContext;
  readonly cont: boolean;
}) {
  const { party, qs } = entry;
  const last = qs.at(-1);
  if (!last) return null;
  const to = party ?? '聞く相手は未定';
  return (
    <Frame
      m={{ at: last.at, side: 'us', kind: 'question' }}
      cont={cont}
      label={`質問の案 ${to} ${qs.length} 点`}
      who={<Who icon="us" text={`あなた → ${to}`} />}
    >
      <p className="group-head">
        {leftoverDrafts(ctx.issue, party, qs) ? '残りの案' : '質問の案'}（{qs.length} 点）
      </p>
      <span className="group-tags">
        {qs.map((q) => (
          <ThreadTag key={q.item} item={q.item} about={q.about} />
        ))}
      </span>
      <DraftsChooser issue={ctx.issue.id} party={party} points={qs.map((q) => ({ item: q.item, text: q.text }))} />
    </Frame>
  );
}

/** 送る前に取り下げた（「聞かない」）・決着した質問。取り下げは「やっぱり聞く」で未決に戻せる */
function ClosedQuestion({ m }: { readonly m: Question }) {
  const { live, busy, run } = useRun();
  if (m.itemStatus !== 'dropped') return <p className="state-mark">この質問は決着しました</p>;
  return (
    <div className="state-line">
      <p className="state-mark">聞かないことにしました</p>
      {live ? (
        <button
          type="button"
          className="btn quiet compact"
          disabled={busy}
          aria-busy={busy}
          onClick={() => void run({ op: 'set_item_status', item: m.item, status: 'open' })}
        >
          やっぱり聞く
        </button>
      ) : null}
    </div>
  );
}

/** だれに聞くか（`set_item_party`。設定の確認先と社内） */
function PartyPick({ m, view }: { readonly m: Question; readonly view: View }) {
  const { live, busy, run } = useRun();
  const [party, setParty] = useState('');
  if (!live) return <p className="small muted">聞く相手が決まっていません。</p>;
  return (
    <form
      className="state-line"
      onSubmit={(e) => {
        e.preventDefault();
        if (party) void run({ op: 'set_item_party', item: m.item, party });
      }}
    >
      <label className="pick">
        <span className="pick-label">だれに聞く</span>
        <select aria-label={`${m.item} をだれに聞くか`} value={party} onChange={(e) => setParty(e.target.value)}>
          <option value="">選ぶ…</option>
          {partyChoices(view).map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="btn primary compact" disabled={busy || !party} aria-busy={busy}>
        決める
      </button>
    </form>
  );
}
