// 論点のルーム：上に固定の 1 行（題・だれの番・次の一手・「詳しく」「直す」）。下は左右に 2 つ：
//   左（主）：手当てが要ること（札。札ごとに 1 行。食い違いは 2 つの言い分と「新しい方を採る」「今の決まりのままにする」）
//            → 結論のカード（要点 → 決まったこと（行）→ 理由 → まだ確かでないこと。案なら 確定・直して確定・却下、確定なら
//            確定を取り消す）と、確定するまでの「わかってきたこと」→ 決まりの候補のまとまり
//            → 畳んだ「やり取りの履歴」（時間順。見るだけ。決める操作はカードとスレッドに。最後に、この論点の変化の記録も畳んで）
//   右（常設）：AI に頼む（狭い幅では下から開くシート）
// 左の欄は論点ごとに読んでいた位置を覚え、開き直したらそこへ戻す（初めては上から）。
import { ArrowLeft, ArrowUpRight, Bot, MessageSquare, Pencil, TriangleAlert, User } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clip } from '../../shared/labels';
import { FLAG_LABELS, type View, type ViewConflict, type ViewIssue, type ViewMessage } from '../../shared/model';
import { isPending } from '../../shared/sending';
import { useLive, useRonten, useRontenStore } from '../context';
import { FLAG_HINTS, issueLog, logRounds, nextStep, roomFlags, roomProgress } from '../rooms';
import { conclusionRows, type RoomLead, roomLead } from '../threads';
import { formatAt, formatDay } from '../when';
import { AiPanel } from './AiPanel';
import { CancelConclusion, ConclusionActions } from './Decide';
import { FactLine, FactMini, FactsChooser } from './Facts';
import { LetterPoints, LetterReplyNote, LetterText } from './Letter';
import { AiText, EvidenceFold, MoreRow, PlainText, RoundDays, StageMark, ThreadTag, TurnMark, useRun } from './parts';
import { RichText } from './RichText';
import { RoomSheet, type SheetTab } from './RoomEdit';
import { ThreadList } from './Thread';
import { ReplyWithdraw, WithdrawnNote } from './Withdraw';

export function Room({ issue, view }: { readonly issue: ViewIssue; readonly view: View }) {
  const store = useRontenStore();
  const [sheet, setSheet] = useState<SheetTab | null>(null);
  const main = useRef<HTMLDivElement>(null);
  const saving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<{ readonly id: string; readonly top: number | null } | null>(null);

  // 読んでいた位置を覚える（スクロールが止まってから、か論点を離れるとき。いちばん上なら覚えない）
  const flush = () => {
    clearTimeout(saving.current);
    const p = pending.current;
    pending.current = null;
    if (p) store.getState().setScroll(p.id, p.top);
  };
  // 開いたとき：前に読んでいた位置へ（初めてなら上から）
  // biome-ignore lint/correctness/useExhaustiveDependencies: 開いた論点が変わったときだけ動かす
  useLayoutEffect(() => {
    const el = main.current;
    if (el) el.scrollTop = store.getState().scrollOf(issue.id) ?? 0;
    return flush;
  }, [issue.id]);
  useEffect(() => () => clearTimeout(saving.current), []);
  const onScroll = () => {
    const el = main.current;
    if (!el) return;
    pending.current = { id: issue.id, top: el.scrollTop > 0 ? el.scrollTop : null };
    clearTimeout(saving.current);
    saving.current = setTimeout(flush, 300);
  };

  // 主ボタンは 1 つ：食い違い（塗らない）→ 結論の案 → 決まりの候補 → 聞くこと の順に先のもの（threads.ts の roomLead）
  const lead = roomLead(issue, view.facts);
  const candidates = view.facts.filter((f) => f.issue === issue.id && f.state === 'proposed');

  return (
    <article className="room" aria-labelledby="room-title">
      <RoomHead issue={issue} view={view} onSheet={setSheet} />
      <div className="room-body">
        <div ref={main} className="room-main" onScroll={onScroll}>
          <RoomFlags issue={issue} view={view} />
          <ConclusionCard issue={issue} view={view} lead={lead} />
          {candidates.length > 0 ? (
            <section className="fact-cands" aria-label="決まりの候補">
              <div>
                <h3 className="part-h">決まりの候補（{candidates.length}）</h3>
                <p className="small muted">チェックした候補を、決まりにする</p>
              </div>
              <FactsChooser facts={candidates} view={view} lead={lead === 'facts'} />
            </section>
          ) : null}
          <ThreadList issue={issue} view={view} leadFree={lead === 'threads'} />
          <History issue={issue} view={view} />
        </div>
        <AiPanel view={view} issue={issue} />
      </div>
      {/* 狭い幅では AI に頼む欄はシート：ルームの下の 1 行から開く（対象はこの論点。広い幅では右に常設なので出さない） */}
      <div className="ai-bar">
        <button
          type="button"
          className="ai-bar-btn"
          aria-label="AI に頼む"
          onClick={() => store.getState().openAi({ all: false })}
        >
          <Bot className="ic-s" aria-hidden="true" />
          <span className="ai-bar-text">AI に頼む…（質問の言い回し・聞くこと・結論の案）</span>
        </button>
      </div>
      {sheet ? <RoomSheet issue={issue} view={view} tab={sheet} onClose={() => setSheet(null)} /> : null}
    </article>
  );
}

/** ルームの頭：1 行（← ・題・だれの番・次の一手・詳しく・直す）。やることなしの論点は、だれの番と次の一手の代わりに段階（確定・保留） */
function RoomHead({
  issue,
  view,
  onSheet,
}: {
  readonly issue: ViewIssue;
  readonly view: View;
  readonly onSheet: (tab: SheetTab) => void;
}) {
  const store = useRontenStore();
  const live = useLive();
  const cameFrom = useRonten((s) => s.cameFrom);
  const board = useRonten((s) => s.issuesView === 'board');
  const backTo =
    cameFrom === 'home' ? 'いまへ' : cameFrom === 'knowledge' ? '決まったことへ' : board ? 'ボードへ' : '一覧へ';
  const next = nextStep(view, issue);
  return (
    <header className="room-head">
      <div className="room-line">
        <button
          type="button"
          className="icon-btn room-back"
          aria-label={backTo}
          title={backTo}
          onClick={() => store.getState().back()}
        >
          <ArrowLeft className="ic" aria-hidden="true" />
        </button>
        <h2 id="room-title" className="room-title">
          {issue.title}
        </h2>
        {issue.turn === 'none' ? <StageMark issue={issue} /> : <TurnMark turn={issue.turn} issue={issue.id} />}
        {next ? (
          <p className="room-next" title={roomProgress(issue)}>
            次：{next}
          </p>
        ) : null}
        <div className="room-tools">
          <button type="button" className="btn quiet compact" onClick={() => onSheet('about')}>
            詳しく
          </button>
          {live ? (
            // 狭い幅では印だけ（隠さない：保留・聞く相手・題などへの入口はここだけ）
            <button
              type="button"
              className="btn quiet compact room-edit-btn"
              aria-label="直す"
              title="直す"
              onClick={() => onSheet('edit')}
            >
              <Pencil className="ic-s" aria-hidden="true" />
              <span className="room-edit-label">直す</span>
            </button>
          ) : null}
        </div>
      </div>
    </header>
  );
}

/**
 * 手当てが要ること（札）：札ごとに 1 行（印・札の名前・何をすればよいか）と、その説明（ID は題のリンク）・関係する質問（押すとそのカードへ）。
 * だれ待ち不明は出さない（質問のカードが「聞く相手」を出す）。AI の札は人が外さない（AI が unflag する）ので、ボタンは置かない。
 * 食い違いは 1 行だけ（決着していないもののうち、人が決めるものを先に）：2 つの言い分・根拠と、どちらを採るかの 2 つのボタン
 */
function RoomFlags({ issue, view }: { readonly issue: ViewIssue; readonly view: View }) {
  const sides = issue.conflict;
  const flags = roomFlags(issue).filter(
    (f, n, all) => f.type !== 'conflict' || all.findIndex((g) => g.type === 'conflict') === n,
  );
  if (flags.length === 0) return null;
  const items = new Map(issue.items.flatMap((i) => (i.hidden ? [] : [[i.id, i] as const])));
  return (
    <section className="room-flags" aria-label="手当てが要ること">
      <ul className="flag-list">
        {flags.map((f, n) => {
          const conflict = f.type === 'conflict' ? sides : null;
          const hint = conflict?.stage === 'taking' ? '新しい方を採った（置き換える結論を待つ）' : FLAG_HINTS[f.type];
          // 食い違いの行は、回答の質問を両側の中に出す（関係する質問の札に同じものを 2 回出さない）
          const related = f.items.flatMap((id) => (id === conflict?.answer?.item ? [] : (items.get(id) ?? [])));
          const note = conflict ? conflict.note : f.note;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: 同じ種類の札が並ぶことがある（AI の札）。並びは view のまま
            <li key={`${f.type}:${n}`} className="flag-row" aria-label={`札 ${FLAG_LABELS[f.type]}`}>
              <p className="flag-head">
                <TriangleAlert className="ic-s" aria-hidden="true" />
                <strong className="flag-name">{FLAG_LABELS[f.type]}</strong>
                {hint ? <span className="flag-hint">{hint}</span> : null}
              </p>
              {note ? <AiText view={view} text={note} className="flag-note" /> : null}
              {conflict ? <ConflictSides conflict={conflict} view={view} /> : null}
              {conflict ? <ConflictDecide issue={issue} conflict={conflict} /> : null}
              {related.length > 0 ? (
                <p className="flag-items">
                  {related.map((i) => (
                    <ThreadTag key={i.id} item={i.id} about={i.text} />
                  ))}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * 食い違いの 2 つの言い分：今の決まり（古い方）↔ 新しい方（相手の回答：質問の文と回答の引用。取り消した返事なら印／
 * 決まりの候補／新しい決まり／資料）。根拠は畳んで下に
 */
function ConflictSides({ conflict, view }: { readonly conflict: ViewConflict; readonly view: View }) {
  const facts = conflict.facts.flatMap((id) => view.facts.find((f) => f.id === id) ?? []);
  const fresh = conflict.fact === null ? null : (view.facts.find((f) => f.id === conflict.fact) ?? null);
  const a = conflict.answer;
  return (
    <>
      <ul className="conflict-sides" aria-label="食い違っているもの">
        <li>
          <p className="tcard-over">今の決まり</p>
          {facts.map((f) => (
            <FactLine key={f.id} fact={f} />
          ))}
        </li>
        {a ? (
          <li data-withdrawn={a.withdrawn ? '' : undefined}>
            <p className="tcard-over">
              新しい方：{a.from ?? '相手'}の回答
              {a.withdrawn ? <span className="warn-text">・取り消した返事</span> : null}
            </p>
            {a.issue ? (
              <AnswerQuestion issue={a.issue} item={a.item} about={a.about} />
            ) : (
              <p className="small">{a.about}</p>
            )}
            <blockquote className="pre reply-text" title={a.id}>
              {a.text}
            </blockquote>
          </li>
        ) : fresh ? (
          <li>
            <p className="tcard-over">新しい方：{fresh.state === 'proposed' ? '決まりの候補' : '新しい決まり'}</p>
            <FactLine fact={fresh} />
          </li>
        ) : (
          <li>
            <p className="tcard-over">新しい方：資料</p>
            <p className="small muted">根拠の引用を見てください</p>
          </li>
        )}
      </ul>
      <EvidenceFold evidence={conflict.evidence} />
    </>
  );
}

/**
 * どちらを採るか（人だけ）：「新しい方を採る」（AI が古い決まりを置き換える結論の案を出す）・「今の決まりのままにする」（食い違いを閉じ、
 * 見直し中が外れる）。2 つは同じ重さの枠で、どちらも塗らない。押したあと 5 秒「元に戻す」（`undo_conflict`）。
 * 新しい方を採ったあとは、結論の案を待つことを 1 行で
 */
function ConflictDecide({ issue, conflict }: { readonly issue: ViewIssue; readonly conflict: ViewConflict }) {
  const store = useRontenStore();
  const { live, busy, run } = useRun();
  if (conflict.stage === 'taking')
    return (
      <p className="small muted">新しい方を採りました。今の決まりを置き換える結論の案を確定すると、決着します。</p>
    );
  if (!live) return null;
  const decide = async (take: 'new' | 'keep') => {
    if (await run({ op: 'resolve_conflict', issue: issue.id, take }))
      store
        .getState()
        .offerUndo(
          take === 'new' ? '新しい方を採りました' : '今の決まりのままにしました',
          [{ op: 'undo_conflict', issue: issue.id }],
          issue.title,
        );
  };
  return (
    <div className="actions conflict-actions">
      <button type="button" className="btn second compact" disabled={busy} onClick={() => void decide('new')}>
        新しい方を採る
      </button>
      <button type="button" className="btn second compact" disabled={busy} onClick={() => void decide('keep')}>
        今の決まりのままにする
      </button>
    </div>
  );
}

/** 回答の質問（押すとその質問のカード。ほかの論点の質問なら、その論点のルームで開く） */
function AnswerQuestion({
  issue,
  item,
  about,
}: {
  readonly issue: string;
  readonly item: string;
  readonly about: string;
}) {
  const store = useRontenStore();
  return (
    <button
      type="button"
      className="thread-tag"
      title={`${item}：この質問のカードを開く`}
      onClick={() => store.getState().openIssue(issue, item)}
    >
      {clip(about, 24)}
    </button>
  );
}

/**
 * 結論のカード：要点 → 決まったこと（案なら結論の案の行、確定ならこの論点の有効な決まり）→ 理由 → まだ確かでないこと →
 * 案なら 確定する・直して確定・却下、確定なら いつでも 確定を取り消す。
 * わかってきたこと（論点の材料）は確定するまでだけ出す（確定したら詳しくで読む。結論・決まったことと同じ中身を重ねない）
 */
function ConclusionCard({
  issue,
  view,
  lead,
}: {
  readonly issue: ViewIssue;
  readonly view: View;
  readonly lead: RoomLead;
}) {
  const c = issue.conclusion;
  const shown = c && c.state !== 'rejected' ? c : null;
  // 札の欄（手当てが要ること）がもう同じ文を出しているもの（食い違いの note）は、わかってきたことに重ねない
  const flagNotes = new Set([...issue.flags.map((f) => f.note), ...(issue.conflict ? [issue.conflict.note] : [])]);
  const decided = shown?.state === 'approved' ? [] : issue.decided.filter((d) => !flagNotes.has(d.text));
  if (!shown && decided.length === 0) return null;
  const rows = conclusionRows(issue, view.facts);
  return (
    <section className="conclusion-part" aria-label="結論">
      {shown ? (
        <div className="ccard" data-state={shown.state}>
          <p className="tcard-over">{shown.state === 'approved' ? '結論（確定）' : '結論の案（AI）'}</p>
          <AiText view={view} text={shown.text} className="conclusion-text" />
          {shown.state === 'proposed' ? (
            <FactMini facts={rows} title="決まったこと" view={view} note="確定すると、この行が決まったことになります" />
          ) : (
            <FactMini facts={rows} title="決まったこと" />
          )}
          {shown.why ? (
            <div className="small conclusion-why">
              <p className="tcard-over">理由</p>
              <AiText view={view} text={shown.why} />
            </div>
          ) : null}
          {shown.risks.length > 0 ? (
            <div className="small conclusion-why">
              <p className="tcard-over">まだ確かでないこと</p>
              <ul className="risk-list">
                {shown.risks.map((r) => (
                  <li key={r}>
                    <AiText view={view} text={r} />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {shown.state === 'proposed' ? (
            <ConclusionActions issue={issue} rows={rows} lead={lead === 'conclusion'} />
          ) : (
            <CancelConclusion issue={issue} />
          )}
        </div>
      ) : null}
      {decided.length > 0 ? (
        <div className="decided">
          <h3 className="part-h">わかってきたこと</h3>
          <ul className="decided-list">
            {decided.map((d) => (
              <li key={`${d.at}:${d.text}`}>
                <AiText view={view} text={d.text} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/** 変化の記録を一度に見せる数（最後の「さらに n 件」で、次の分を足す） */
const LOG_STEP = 8;

/**
 * やり取りの履歴（時間順。見るだけ）。畳んで置く（やり取りも変化の記録も無ければ出さない）。論点の経緯を読む所はここ 1 つ：
 * 最後に、この論点の変化の記録（ベルの変化の記録と同じ形：日ごと・だれと時刻・文の頭の自分の題は外す・8 件ずつ）を畳んで置く
 */
function History({ issue, view }: { readonly issue: ViewIssue; readonly view: View }) {
  const [count, setCount] = useState(LOG_STEP);
  const log = issueLog(issue).length;
  if (issue.timeline.length === 0 && log === 0) return null;
  return (
    <details className="fold history">
      <summary>やり取りの履歴（{issue.timeline.length}）</summary>
      {issue.timeline.length > 0 ? (
        <ol className="bubbles" aria-label="やり取り">
          {issue.timeline.map((m, i) => {
            const prev = issue.timeline[i - 1];
            return (
              <Bubble
                key={messageKey(m, i)}
                m={m}
                issue={issue}
                view={view}
                cont={prev !== undefined && prev.side === m.side}
              />
            );
          })}
        </ol>
      ) : null}
      {log > 0 ? (
        <details className="fold room-log">
          <summary>この論点の変化の記録（{log}）</summary>
          <RoundDays
            view={view}
            now={new Date()}
            level={4}
            rounds={logRounds(issue, count).map((r) => ({
              key: r.key,
              label: `往復 ${r.round}`,
              by: r.by,
              at: r.at,
              fresh: false,
              changes: r.texts,
            }))}
          />
          <MoreRow rest={log - count} step={LOG_STEP} onMore={() => setCount(count + LOG_STEP)} />
        </details>
      ) : null}
    </details>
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

/** 質問の状態の一言（履歴の吹き出し。決める操作はカードで） */
function questionMark(m: Extract<ViewMessage, { kind: 'question' }>): string {
  // 聞かないにした質問は、送る前の案のままでも、そう言う（「案（カードで確かめる）」と言わない）
  if (m.state !== 'sent' && (m.itemStatus === 'dropped' || (!isPending(m.itemStatus) && m.state === 'rejected')))
    return '聞かないことにしました';
  switch (m.state) {
    case 'todo':
      return 'AI が質問の文を書く';
    case 'proposed':
      return '案（聞くことのカードで確かめる）';
    case 'approved':
      return 'まだ送っていない';
    case 'sent':
      return `✓ 送った${m.sentAt ? ` ${formatDay(m.sentAt)}` : ''}`;
    case 'rejected':
      return '別案を頼みました';
  }
}

function Bubble({
  m,
  issue,
  view,
  cont,
}: {
  readonly m: ViewMessage;
  readonly issue: ViewIssue;
  readonly view: View;
  /** 前と同じ話し手が続く（間を詰める） */
  readonly cont: boolean;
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
          <p className="bubble-text pre">{m.text}</p>
          <p className="state-mark">{questionMark(m)}</p>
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
          withdrawn={m.withdrawn}
        >
          {m.withdrawn ? m.intake ? <ReplyWithdraw intake={m.intake} /> : <WithdrawnNote reason={null} /> : null}
          <p className="bubble-text pre">{m.text}</p>
          {m.source ? (
            <p className="bubble-foot">
              <PlainText view={view} text={m.source} />
            </p>
          ) : null}
        </Frame>
      );
    case 'memo':
      return (
        <Frame m={m} cont={cont} label={`メモ ${m.memo}`} who={<Who icon="me" text="あなた・メモ" />}>
          <RichText text={m.text} className="bubble-text" />
        </Frame>
      );
    case 'decided':
      return (
        <Frame m={m} cont={cont} label="わかってきたこと" who={<Who icon="ai" text="AI・わかってきたこと" />}>
          <AiText view={view} text={m.text} className="bubble-text" />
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
          <AiText view={view} text={m.text} className="bubble-text conclusion-text" />
          {m.why ? (
            <div className="small conclusion-why">
              <p className="tcard-over">理由</p>
              <AiText view={view} text={m.why} />
            </div>
          ) : null}
          {m.state === 'rejected' && m.reason ? <p className="small muted pre">却下の理由：{m.reason}</p> : null}
        </Frame>
      );
    case 'want_conclusion':
      return (
        <Frame m={m} cont={cont} label="結論の依頼" who={<Who icon="me" text="あなた" />}>
          <p className="bubble-text">結論の案を頼みました。</p>
        </Frame>
      );
    case 'message':
      return (
        <Frame m={m} cont={cont} label="AI のメッセージ" who={<Who icon="ai" text="AI" />}>
          <AiText view={view} text={m.text} className="bubble-text" />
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
        </Frame>
      );
    case 'letter_reply': {
      const letter = issue.timeline.find(
        (x): x is Extract<ViewMessage, { kind: 'letter' }> => x.kind === 'letter' && x.letter === m.letter,
      );
      return (
        <Frame
          m={m}
          cont={cont}
          label={`文への返事 ${m.intake}`}
          who={<Who icon="them" text={`${m.from}・文への返事`} />}
        >
          {letter ? <LetterReplyNote r={m} m={letter} issue={issue.id} /> : <p className="bubble-text pre">{m.text}</p>}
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
  withdrawn,
  children,
}: {
  readonly m: { readonly at: string; readonly side: ViewMessage['side']; readonly kind: string };
  readonly cont: boolean;
  readonly label: string;
  readonly who: ReactNode;
  readonly tag?: ReactNode;
  /** 人が取り消した返事（本文を薄く打ち消し線に） */
  readonly withdrawn?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <li
      className="bubble"
      data-side={m.side}
      data-kind={m.kind}
      data-cont={cont ? '' : undefined}
      data-withdrawn={withdrawn ? '' : undefined}
      aria-label={label}
    >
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
