// いま（ホーム）：件数の 1 行 → 「いまやること」のカード 1 枚（押すボタンもカードの中に 1 つ。済ませると次のカード）
// → ほかのやること（1 行ずつ）→ 返事待ち（相手ごとに 1 行）→ あらすじ（2 行）。最近の変化はベル（履歴）に置く。
// 決めることはルームの中で済ませる（判断 16）。はじめには 1 行（使い方へ）。1568×940 で 1 画面に収まる量にする。
import { ChevronRight, X } from 'lucide-react';
import { useState } from 'react';
import { clip } from '../../shared/labels';
import type { HumanOp, View, ViewIssue, ViewMessage, ViewTodo } from '../../shared/model';
import { isPending } from '../../shared/sending';
import { useAiActive, useRonten, useRontenStore } from '../context';
import {
  awaitingByParty,
  formatAt,
  formatDay,
  groupTimeline,
  homeCounts,
  homeStep,
  type LateReply,
  leftoverDrafts,
  letterText,
  type Outbox,
  outboxQuestions,
  outboxUnmark,
  sendNote,
} from '../derive';
import { DraftsChooser, SendFlow } from './Decide';
import { HelpDialog } from './Help';
import { LetterActions, type LetterMessage, LetterPoints, LetterText } from './Letter';
import { AiNote, Clamp, CopyButton } from './parts';

type Question = Extract<ViewMessage, { kind: 'question' }>;

/** いまやること 1 つ */
type Card =
  /** あなたの番の論点で、OK 済みの質問を相手に送る（カードの中で コピー → 送り済みにする） */
  | {
      readonly kind: 'send-room';
      readonly issue: ViewIssue;
      readonly party: string;
      readonly qs: readonly { readonly issue: ViewIssue; readonly q: Question }[];
    }
  /** あなたの番の論点で、同じ確認先に質問の案が何点か：選んで文を作ってもらう（カードの中で） */
  | {
      readonly kind: 'drafts';
      readonly issue: ViewIssue;
      readonly party: string | null;
      readonly qs: readonly Question[];
    }
  /** あなたの番の論点で、相手に出す文を確かめる・送る（ルームの文の吹き出しと同じ部品） */
  | { readonly kind: 'letter'; readonly issue: ViewIssue; readonly m: LetterMessage }
  /** あなたの番の論点を開いて決める */
  | { readonly kind: 'room'; readonly issue: ViewIssue }
  /** 相手に出す質問（相手ごと）を送る */
  | { readonly kind: 'send'; readonly out: Outbox }
  /** 返事が遅れている（確認先ごと）：もう一度コピー・ルームで見る（催促するかは人が決める） */
  | { readonly kind: 'nudge'; readonly party: string; readonly replies: readonly LateReply[] }
  /** エージェントに言う（say があればコピー）・待つ */
  | { readonly kind: 'say'; readonly text: string; readonly say: string | null };

/** 論点の中に、あなたが確かめる案（未決の質問の案・結論の案）があるか */
const hasDraft = (issue: ViewIssue): boolean =>
  issue.timeline.some(
    (m) =>
      (m.kind === 'question' && m.state === 'proposed' && isPending(m.itemStatus)) ||
      (m.kind === 'conclusion' && m.state === 'proposed'),
  );

function pickCard(view: View, thinking: boolean): Card {
  const step = homeStep(view, thinking);
  if (step.kind === 'room') {
    const issue = step.issue;
    const drafts = groupTimeline(issue.timeline).find((e) => e.kind === 'drafts');
    if (drafts?.kind === 'drafts') return { kind: 'drafts', issue, party: drafts.party, qs: drafts.qs };
    const letter = issue.timeline.findLast(
      (m): m is LetterMessage => m.kind === 'letter' && (m.state === 'proposed' || m.state === 'approved'),
    );
    if (letter) return { kind: 'letter', issue, m: letter };
    const unsent = view.outbox.flatMap((o) => outboxQuestions(view, o)).filter((u) => u.issue.id === issue.id);
    const party = unsent[0]?.q.party;
    if (!hasDraft(issue) && party) {
      return { kind: 'send-room', issue, party, qs: unsent.filter((u) => u.q.party === party) };
    }
    return { kind: 'room', issue };
  }
  if (step.kind === 'send') {
    const out = view.outbox[0];
    if (out) return { kind: 'send', out };
  }
  if (step.kind === 'nudge') return { kind: 'nudge', party: step.party, replies: step.replies };
  return { kind: 'say', text: step.kind === 'say' ? step.text : '', say: step.kind === 'say' ? step.say : null };
}

export function HomePage({ view }: { readonly view: View }) {
  const intro = useRonten((s) => s.intro);
  const thinking = useRonten((s) => s.thinking !== null);
  const active = useAiActive();
  const card = pickCard(view, thinking);
  return (
    <div className="page home">
      {intro ? <Intro /> : null}
      <p className="home-counts">{homeCounts(view, active)}</p>
      <NowCard view={view} card={card} />
      <Others view={view} card={card} />
      <Awaiting view={view} />
      <Story view={view} />
    </div>
  );
}

/** 初めてのときだけ：1 行（使い方へ） */
function Intro() {
  const store = useRontenStore();
  const [help, setHelp] = useState(false);
  return (
    <section className="intro" aria-label="はじめに">
      <p>
        初めてなら、まず
        <button type="button" className="btn quiet in-text" onClick={() => setHelp(true)}>
          使い方
        </button>
        を見てください。
      </p>
      <button
        type="button"
        className="icon-btn"
        aria-label="はじめにを閉じる"
        title="閉じる"
        onClick={() => store.getState().closeIntro()}
      >
        <X className="ic-s" aria-hidden="true" />
      </button>
      {help ? <HelpDialog onClose={() => setHelp(false)} /> : null}
    </section>
  );
}

/** 送る前の AI の注意（その質問より新しいもの） */
function SendNotes({
  view,
  qs,
}: {
  readonly view: View;
  readonly qs: readonly { readonly issue: ViewIssue; readonly q: Question }[];
}) {
  const notes = qs.flatMap(({ issue, q }) => {
    const note = sendNote(issue, [q.item], q.at);
    return note ? [{ item: q.item, note }] : [];
  });
  return (
    <>
      {notes.map((n) => (
        <AiNote key={n.item} title="送る前に（AI）" text={n.note} view={view} />
      ))}
    </>
  );
}

/** 送る前の点（論点つき）から、相手に出す 1 通の本文 */
const linesOf = (qs: readonly { readonly q: Question }[]): string => letterText(qs.map(({ q }) => q));

function NowCard({ view, card }: { readonly view: View; readonly card: Card }) {
  const store = useRontenStore();
  const open = (issue: ViewIssue, primary: boolean) => (
    <button
      type="button"
      className={primary ? 'btn primary' : 'btn quiet'}
      onClick={() => store.getState().openIssue(issue.id)}
    >
      ルームで見る
      {primary ? null : <ChevronRight className="ic-s" aria-hidden="true" />}
    </button>
  );
  switch (card.kind) {
    case 'send-room': {
      const items = card.qs.map(({ q }) => q.item);
      return (
        <section className="card" aria-label="いまやること">
          <p className="card-over">{card.issue.title}</p>
          <p className="card-lead">
            {card.party}に質問を {card.qs.length} 件送る
          </p>
          <Clamp className="card-quote" text={card.qs.map(({ q }) => q.text).join('\n')} />
          <SendNotes view={view} qs={card.qs} />
          <div className="card-actions">
            <SendFlow
              text={linesOf(card.qs)}
              name={`${card.party} への質問`}
              mark={items.map((item): HumanOp => ({ op: 'mark_sent_item', item }))}
              unmark={items.map((item): HumanOp => ({ op: 'unmark_sent_item', item }))}
            />
            {open(card.issue, false)}
          </div>
        </section>
      );
    }
    case 'drafts':
      return (
        <section className="card" aria-label="いまやること">
          <p className="card-over">{card.issue.title}</p>
          <p className="card-lead">
            {`${card.party ?? '聞く相手は未定'}への${leftoverDrafts(card.issue, card.party, card.qs) ? '残りの案' : '質問の案'}（${card.qs.length} 点）から、出すものを選ぶ`}
          </p>
          <DraftsChooser
            issue={card.issue.id}
            party={card.party}
            points={card.qs.map((q) => ({ item: q.item, text: q.text }))}
          />
          <div className="card-actions">{open(card.issue, false)}</div>
        </section>
      );
    case 'letter':
      return (
        <section className="card" aria-label="いまやること">
          <p className="card-over">{card.issue.title}</p>
          <p className="card-lead">
            {card.m.state === 'proposed' ? `${card.m.party}に出す文を確かめる` : `${card.m.party}に文を送る`}
          </p>
          <LetterText m={card.m} />
          <LetterPoints m={card.m} />
          <LetterActions m={card.m} issue={card.issue} view={view} />
          <div className="card-actions">{open(card.issue, false)}</div>
        </section>
      );
    case 'room':
      return (
        <section className="card" aria-label="いまやること">
          <p className="card-over">{card.issue.title}</p>
          <p className="card-lead">{card.issue.next}</p>
          <div className="card-actions">{open(card.issue, true)}</div>
        </section>
      );
    case 'send': {
      const { out } = card;
      const qs = outboxQuestions(view, out);
      return (
        <section className="card" aria-label="いまやること">
          <p className="card-over">相手に出す質問</p>
          <p className="card-lead">
            {out.party}に質問を {out.count} 件送る
          </p>
          {qs.length > 0 ? <Clamp className="card-quote" text={qs.map(({ q }) => q.text).join('\n')} /> : null}
          <details className="fold">
            <summary>送る文を見る</summary>
            <p className="pre quote-box">{out.text}</p>
          </details>
          <SendNotes view={view} qs={qs} />
          <div className="card-actions">
            <SendFlow
              text={out.text}
              name={`${out.party} への質問`}
              unmark={outboxUnmark(out)}
              mark={[{ op: 'mark_sent', party: out.party }]}
            />
          </div>
        </section>
      );
    }
    case 'nudge': {
      const count = card.replies.reduce((n, r) => n + r.items.length, 0);
      const first = card.replies.find((r) => r.issue !== null);
      return (
        <section className="card" aria-label="いまやること">
          <p className="card-over">返事待ち</p>
          <p className="card-lead">
            {card.party}からの返事が遅れています（{count} 件）
          </p>
          <ul className="late-list">
            {card.replies.map((r) => {
              const item = r.items[0];
              return (
                <li key={r.letter?.letter ?? item?.id}>
                  <span className="late-title">{r.issue?.title ?? '論点に入っていない質問'}</span>
                  <span className="late-what">
                    {r.letter ? `${card.party}への文（${r.letter.points.length} 点）` : clip(item?.text ?? '', 30)}
                  </span>
                  <span className="id">{r.letter?.letter ?? item?.id}</span>
                </li>
              );
            })}
          </ul>
          <p className="small muted">催促するかは、あなたが決めます。もう一度送るときは、コピーして送ってください。</p>
          <div className="card-actions">
            <CopyButton
              text={card.replies.map((r) => r.text).join('\n\n')}
              label="もう一度コピー"
              name={`${card.party}への質問をもう一度コピー`}
              className="btn primary"
            />
            <button
              type="button"
              className="btn quiet"
              onClick={() =>
                first?.issue
                  ? store.getState().openIssue(first.issue.id, first.items[0]?.id ?? null)
                  : store.getState().openUnassigned()
              }
            >
              ルームで見る
              <ChevronRight className="ic-s" aria-hidden="true" />
            </button>
          </div>
        </section>
      );
    }
    case 'say':
      return (
        <section className="card" aria-label="いまやること">
          <p className="card-lead">{card.text}</p>
          {card.say ? (
            <div className="card-actions">
              <CopyButton text={card.say} label={`『${card.say}』をコピー`} className="btn primary" />
            </div>
          ) : null}
        </section>
      );
  }
}

const OTHER_TODO: Partial<Record<ViewTodo['kind'], string>> = {
  rule: 'ルールの案を確かめる',
  internal: '社内で決めることがある',
  assign: 'だれに聞くか決める',
};

/** カードに入らなかったやること：あなたの番のほかの論点・論点に入らないやること・ほかの相手に出す質問。1 行ずつ */
function Others({ view, card }: { readonly view: View; readonly card: Card }) {
  const store = useRontenStore();
  const shownIssue =
    card.kind === 'room' || card.kind === 'send-room' || card.kind === 'drafts' || card.kind === 'letter'
      ? card.issue.id
      : null;
  const mine = view.issues.filter((i) => i.turn === 'you' && i.id !== shownIssue);
  const loose = view.todo.filter((t) => t.issue === null && OTHER_TODO[t.kind]);
  // カードで扱っている相手の分は出さない（カードの論点のほかにも、その相手に出す質問があるときだけ出す）
  const outbox = view.outbox.filter((o) =>
    card.kind === 'send' || card.kind === 'letter'
      ? o.party !== (card.kind === 'send' ? card.out.party : card.m.party)
      : card.kind === 'send-room' && o.party === card.party
        ? o.count > card.qs.length
        : true,
  );
  if (mine.length + loose.length + outbox.length === 0) return null;
  return (
    <section className="others" aria-labelledby="others-h">
      <h2 id="others-h" className="part-h">
        ほかのやること
      </h2>
      <ul className="line-list">
        {mine.map((issue) => (
          <li key={issue.id}>
            <button type="button" className="line" onClick={() => store.getState().openIssue(issue.id)}>
              <span className="line-title">{issue.title}</span>
              <span className="line-note">{issue.next}</span>
              <ChevronRight className="ic-s" aria-hidden="true" />
            </button>
          </li>
        ))}
        {loose.map((t) => (
          <li key={`${t.kind}:${t.item ?? ''}`}>
            <button
              type="button"
              className="line"
              onClick={() => (t.kind === 'rule' ? store.getState().go('rules') : store.getState().openUnassigned())}
            >
              <span className="line-title">{OTHER_TODO[t.kind]}</span>
              <span className="line-note">{t.text}</span>
              <ChevronRight className="ic-s" aria-hidden="true" />
            </button>
          </li>
        ))}
        {outbox.map((o) => {
          const unmark = outboxUnmark(o);
          return (
            <li key={o.party} className="line line-send" aria-label={`${o.party} への質問`}>
              <span className="line-title">
                {o.party}に質問を {o.count} 件送る
              </span>
              <SendFlow
                text={o.text}
                name={`${o.party} への質問`}
                unmark={unmark}
                mark={[{ op: 'mark_sent', party: o.party }]}
                tone="second"
                compact
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 返事待ち：相手ごとに 1 行（件数・いちばん古い日・遅れ）。押すと、いちばん古い質問のやり取りを開く */
function Awaiting({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const groups = awaitingByParty(view);
  if (groups.length === 0) return null;
  const late = new Set(view.todo.flatMap((t) => (t.kind === 'nudge' && t.item ? [t.item] : [])));
  return (
    <section className="awaiting" aria-labelledby="awaiting-h">
      <h2 id="awaiting-h" className="part-h">
        返事待ち
      </h2>
      <ul className="line-list">
        {groups.map((g) => {
          const oldest = [...g.items].sort((a, b) => (a.askedAt ?? '').localeCompare(b.askedAt ?? ''))[0];
          const lates = g.items.filter((i) => late.has(i.id)).length;
          if (!oldest) return null;
          return (
            <li key={g.party}>
              <button
                type="button"
                className="line"
                aria-label={`${g.party} の返事待ち ${g.items.length} 件`}
                onClick={() =>
                  oldest.issue ? store.getState().openIssue(oldest.issue, oldest.id) : store.getState().openUnassigned()
                }
              >
                <span className="line-title">{g.party}</span>
                <span className="line-note">
                  <span className="num">{g.items.length}</span> 件
                  {oldest.askedAt ? `・いちばん古い ${formatDay(oldest.askedAt)}` : ''}
                  {lates > 0 ? <span className="warn-text">・遅れ {lates}</span> : null}
                </span>
                <ChevronRight className="ic-s" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** あらすじ：2 行で切る。次の一手は上のカードだけ（本文の「次：」の行は出さない）。古いときは薄く「（古い）」 */
function Story({ view }: { readonly view: View }) {
  if (!view.story) return null;
  const text = view.story.text
    .split('\n')
    .filter((line) => !/^\s*次[：:]/u.test(line))
    .join('\n')
    .trim();
  const old = view.storyBehind > 0;
  return (
    <section className="story" aria-labelledby="story-h" data-old={old ? '' : undefined}>
      <h2 id="story-h" className="part-h">
        あらすじ
      </h2>
      <Clamp className="story-text" text={old ? `（古い）${text}` : text} />
      <p className="story-at num">
        {formatAt(view.story.at)} に AI が書いた
        {old ? `・このあと ${view.storyBehind} 件の変化` : ''}
      </p>
    </section>
  );
}
