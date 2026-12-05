// 論点のルーム：上に固定の 1 行（題・だれの番・次の一手・「詳しく」「直す」）。下は左右に 2 つ：
//   左（主）：手当てが要ること（札。札ごとに 1 行）→ 結論のカード（案なら 確定・直して確定・却下、確定なら 確定を取り消す。
//            有効な決まりの短い箇条）とわかっていること → 決まりの候補のまとまり
//            → 畳んだ「やり取りの履歴」（時間順。見るだけ。決める操作はカードとスレッドに）
//   右（常設）：AI に頼む（狭い幅では下から開くシート）
// 左の欄は論点ごとに読んでいた位置を覚え、開き直したらそこへ戻す（初めては上から）。
import { ArrowLeft, ArrowUpRight, Bot, MessageSquare, Pencil, TriangleAlert, User } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FLAG_LABELS, type View, type ViewIssue, type ViewMessage } from '../../shared/model';
import { isPending } from '../../shared/sending';
import { useLive, useRonten, useRontenStore } from '../context';
import { FLAG_HINTS, nextStep, roomFlags, roomProgress } from '../rooms';
import { formatAt, formatDay } from '../when';
import { AiPanel } from './AiPanel';
import { CancelConclusion, ConclusionActions } from './Decide';
import { FactMini, FactsChooser } from './Facts';
import { LetterPoints, LetterReplyNote, LetterText } from './Letter';
import { AiText, StageMark, ThreadTag, TurnMark } from './parts';
import { RichText } from './RichText';
import { RoomSheet, type SheetTab } from './RoomEdit';
import { ThreadList } from './Thread';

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

  // 主ボタンは 1 つ：結論の案 → 決まりの候補 → 聞くこと の順に先のもの
  const conclusionLeads = issue.conclusion?.state === 'proposed';
  const candidates = view.facts.filter((f) => f.issue === issue.id && f.state === 'proposed');

  return (
    <article className="room" aria-labelledby="room-title">
      <RoomHead issue={issue} onSheet={setSheet} />
      <div className="room-body">
        <div ref={main} className="room-main" onScroll={onScroll}>
          <RoomFlags issue={issue} view={view} />
          <ConclusionCard issue={issue} view={view} />
          {candidates.length > 0 ? (
            <section className="fact-cands" aria-label="決まりの候補">
              <p className="tgroup-head">
                <strong>決まりの候補（{candidates.length} 件）</strong>
                <span className="muted">：チェックした候補を、決まりにする</span>
              </p>
              <FactsChooser facts={candidates} view={view} lead={!conclusionLeads} />
            </section>
          ) : null}
          <ThreadList issue={issue} view={view} leadFree={!conclusionLeads && candidates.length === 0} />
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
          <span className="ai-bar-text">AI に頼む…（質問の言い回し・確認事項・結論の案）</span>
        </button>
      </div>
      {sheet ? <RoomSheet issue={issue} view={view} tab={sheet} onClose={() => setSheet(null)} /> : null}
    </article>
  );
}

/** ルームの頭：1 行（← ・題・だれの番・次の一手・詳しく・直す）。やることなしの論点は、だれの番と次の一手の代わりに段階（確定・保留） */
function RoomHead({ issue, onSheet }: { readonly issue: ViewIssue; readonly onSheet: (tab: SheetTab) => void }) {
  const store = useRontenStore();
  const live = useLive();
  const cameFrom = useRonten((s) => s.cameFrom);
  const backTo = cameFrom === 'home' ? 'いまへ' : cameFrom === 'knowledge' ? '決まったことへ' : '一覧へ';
  const next = nextStep(issue);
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
 * だれ待ち不明は出さない（質問のカードが「聞く相手」を出す）。AI の札は人が外さない（AI が unflag する）ので、ボタンは置かない
 */
function RoomFlags({ issue, view }: { readonly issue: ViewIssue; readonly view: View }) {
  const flags = roomFlags(issue);
  if (flags.length === 0) return null;
  const items = new Map(issue.items.flatMap((i) => (i.hidden ? [] : [[i.id, i] as const])));
  return (
    <section className="room-flags" aria-label="手当てが要ること">
      <ul className="flag-list">
        {flags.map((f, n) => {
          const hint = FLAG_HINTS[f.type];
          const related = f.items.flatMap((id) => items.get(id) ?? []);
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: 同じ種類の札が並ぶことがある（AI の札）。並びは view のまま
            <li key={`${f.type}:${n}`} className="flag-row" aria-label={`札 ${FLAG_LABELS[f.type]}`}>
              <p className="flag-head">
                <TriangleAlert className="ic-s" aria-hidden="true" />
                <strong className="flag-name">{FLAG_LABELS[f.type]}</strong>
                {hint ? <span className="flag-hint">{hint}</span> : null}
              </p>
              {f.note ? <AiText view={view} text={f.note} className="flag-note" /> : null}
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

/** 結論のカード（案なら 確定する・直して確定・却下、確定なら いつでも 確定を取り消す）と、わかっていること */
function ConclusionCard({ issue, view }: { readonly issue: ViewIssue; readonly view: View }) {
  const c = issue.conclusion;
  const shown = c && c.state !== 'rejected' ? c : null;
  if (!shown && issue.decided.length === 0) return null;
  const facts = view.facts.filter((f) => f.issue === issue.id && f.state === 'active');
  return (
    <section className="conclusion-part" aria-label="結論">
      {shown ? (
        <div className="ccard" data-state={shown.state}>
          <p className="tcard-over">{shown.state === 'approved' ? '結論（確定）' : '結論の案（AI）'}</p>
          <AiText view={view} text={shown.text} className="conclusion-text" />
          {shown.why ? (
            <div className="small conclusion-why">
              <p className="muted">理由</p>
              <AiText view={view} text={shown.why} />
            </div>
          ) : null}
          {shown.risks.length > 0 ? (
            <div className="small conclusion-why">
              <p className="muted">まだ確かでないこと</p>
              <ul className="risk-list">
                {shown.risks.map((r) => (
                  <li key={r}>
                    <AiText view={view} text={r} />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <FactMini facts={facts} title="決まり" />
          {shown.state === 'proposed' ? <ConclusionActions issue={issue} /> : <CancelConclusion issue={issue} />}
        </div>
      ) : null}
      {issue.decided.length > 0 ? (
        <div className="decided">
          <h3 className="part-h">わかっていること</h3>
          <ul className="decided-list">
            {issue.decided.map((d) => (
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

/** やり取りの履歴（時間順。見るだけ）。畳んで置く */
function History({ issue, view }: { readonly issue: ViewIssue; readonly view: View }) {
  return (
    <details className="fold history">
      <summary>やり取りの履歴（{issue.timeline.length}）</summary>
      {issue.timeline.length === 0 ? <p className="muted small">まだやり取りはありません。</p> : null}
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
  if (!isPending(m.itemStatus) && m.state === 'rejected') return 'この質問はやめました';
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
        >
          <p className="bubble-text pre">{m.text}</p>
          {m.source ? <p className="bubble-foot">{m.source}</p> : null}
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
        <Frame m={m} cont={cont} label="わかっていること" who={<Who icon="ai" text="AI・わかっていること" />}>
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
              <p className="muted">理由</p>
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
  children,
}: {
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
