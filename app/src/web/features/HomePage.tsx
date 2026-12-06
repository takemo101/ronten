// いま（ホーム）：件数の 1 行 → 「いまやること」のカード 1 枚（押すボタンもカードの中に 1 つ。済ませると次のカード）
// → ほかのやること（1 行ずつ。押すと行く。送る行は、その相手の送るカードをここに出す。論点なしの決まりの候補は、決まったことの候補へ）
// → 返事待ち（相手ごとに 1 行）→ あらすじ（2 行。横に「現状のまとめをコピー」）。決まりの候補はカードの中で選んで決まりにする（ルームと同じ部品）。
// カードは、やること（view.todo）の順の先頭（保留は除く）。最近の変化はベル（履歴）に置く。
// 決めることはルームの中で済ませる（判断 16）。はじめには 1 行（使い方へ）、閉じたあとに一度だけ知らせの案内 1 行（判断 22）。1568×940 で 1 画面に収まる量にする。
import { ChevronRight, X } from 'lucide-react';
import { useState } from 'react';
import { clip } from '../../shared/labels';
import type { HumanOp, View, ViewIssue } from '../../shared/model';
import { aiWorkingOn } from '../aiTurn';
import { useLive, useRonten, useRontenStore } from '../context';
import {
  awaitingByParty,
  cardKey,
  type HomeCard,
  homeCounts,
  OTHER_TODO,
  otherTodos,
  outboxQuestions,
  outboxUnmark,
  pickCard,
} from '../home';
import { titledText } from '../idText';
import { nextText } from '../rooms';
import { leftoverDrafts, letterText, type QuestionMessage, sendNote } from '../timeline';
import { formatDay, formatWhen } from '../when';
import { DraftsChooser, SendFlow } from './Decide';
import { FactsChooser } from './Facts';
import { HelpDialog } from './Help';
import { LetterActions, LetterPoints, LetterText } from './Letter';
import { NotifyHint } from './Notify';
import { AiNote, Clamp, CopyButton } from './parts';
import { ReportCopy } from './Report';

export function HomePage({ view }: { readonly view: View }) {
  const intro = useRonten((s) => s.intro);
  const thinking = useRonten((s) => s.thinking);
  // ほかのやることの送る行を押したら、その相手の送るカードをここに出す（送り終えたら、ふつうの順に戻る）
  const [focus, setFocus] = useState<string | null>(null);
  const focused = focus ? view.outbox.find((o) => o.party === focus) : undefined;
  const card: HomeCard = focused
    ? { kind: 'send', out: focused }
    : pickCard(view, thinking !== null && !thinking.stalled);
  const counts = homeCounts(view, (issue) => aiWorkingOn(view, thinking, issue));
  return (
    <div className="page home">
      {intro ? <Intro /> : null}
      <NotifyHint />
      {counts ? <p className="home-counts">{counts}</p> : null}
      <NowCard key={cardKey(card)} view={view} card={card} />
      <Others view={view} card={card} onSend={setFocus} />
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
  readonly qs: readonly { readonly issue: ViewIssue; readonly q: QuestionMessage }[];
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
const linesOf = (qs: readonly { readonly q: QuestionMessage }[]): string => letterText(qs.map(({ q }) => q));

function NowCard({ view, card }: { readonly view: View; readonly card: HomeCard }) {
  const store = useRontenStore();
  const open = (issue: ViewIssue, primary: boolean, item: string | null = null) => (
    <button
      type="button"
      className={primary ? 'btn primary' : 'jump'}
      onClick={() => store.getState().openIssue(issue.id, item)}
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
              about={card.issue.title}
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
            {`${card.party ?? '聞く相手は未定'}への${leftoverDrafts(card.issue, card.party, card.qs) ? '残りの案' : '質問の案'}（${card.qs.length} 件）から、出すものを選ぶ`}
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
          <p className="card-lead">{nextText(view, card.issue)}</p>
          <div className="card-actions">{open(card.issue, true, card.item)}</div>
        </section>
      );
    case 'unassigned':
      return (
        <section className="card" aria-label="いまやること">
          <p className="card-over">まだ論点に入っていない質問</p>
          <p className="card-lead">{card.text}</p>
          <div className="card-actions">
            <button type="button" className="btn primary" onClick={() => store.getState().openUnassigned()}>
              質問を見る
            </button>
          </div>
        </section>
      );
    case 'rule':
      return (
        <section className="card" aria-label="いまやること">
          <p className="card-over">ルール</p>
          <p className="card-lead">ルールの案を確かめる</p>
          <p className="muted">{card.text}</p>
          <div className="card-actions">
            <button type="button" className="btn primary" onClick={() => store.getState().go('rules')}>
              ルールを見る
            </button>
          </div>
        </section>
      );
    case 'facts':
      return (
        <section className="card" aria-label="いまやること">
          <p className="card-over">{card.issue?.title ?? '論点なし（資料・既存の一覧から）'}</p>
          <p className="card-lead">決まりの候補（{card.facts.length} 件）から、決まりにするものを選ぶ</p>
          <FactsChooser facts={card.facts} view={view} />
          {card.issue ? <div className="card-actions">{open(card.issue, false)}</div> : null}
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
              about={`${out.party}への質問`}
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
                <li key={r.letter?.letter ?? item?.id} title={r.letter?.letter ?? item?.id}>
                  <span className="late-title">{r.issue?.title ?? '論点に入っていない質問'}</span>
                  <span className="late-what">
                    {r.letter ? `${card.party}への文（${r.letter.points.length} 点）` : clip(item?.text ?? '', 30)}
                  </span>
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
              className="jump"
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

/**
 * カードに入らなかったやること：あなたの番のほかの論点・論点に入らないやること・相手に出す質問。1 行ずつ。
 * どの行も押すと行く（›）。送る行は、その相手の送るカードを「いま」のカードに出す（決める操作はカード 1 枚に集める）。
 * 同じ質問を 2 か所に出さない：送る行に入っている論点（送るだけの論点）は論点の行に出さない
 */
function Others({
  view,
  card,
  onSend,
}: {
  readonly view: View;
  readonly card: HomeCard;
  readonly onSend: (party: string) => void;
}) {
  const store = useRontenStore();
  const { mine, loose, outbox } = otherTodos(view, card);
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
              <span className="line-note">{nextText(view, issue)}</span>
              <ChevronRight className="ic-s" aria-hidden="true" />
            </button>
          </li>
        ))}
        {loose.map((t) => (
          <li key={`${t.kind}:${t.item ?? ''}`}>
            <button
              type="button"
              className="line"
              onClick={() =>
                t.kind === 'rule'
                  ? store.getState().go('rules')
                  : t.kind === 'facts'
                    ? store.getState().openFacts()
                    : store.getState().openUnassigned()
              }
            >
              <span className="line-title">
                {t.kind === 'rule'
                  ? `ルールの案（${view.rules.filter((r) => r.status === 'proposed').length} 件）`
                  : OTHER_TODO[t.kind]}
              </span>
              {t.kind === 'rule' ? null : (
                <span className="line-note">
                  {t.kind === 'facts'
                    ? `決まりの候補を確かめる（${view.facts.filter((f) => f.issue === null && f.state === 'proposed').length} 件）`
                    : t.text}
                </span>
              )}
              <ChevronRight className="ic-s" aria-hidden="true" />
            </button>
          </li>
        ))}
        {outbox.map((o) => (
          <li key={o.party}>
            <button type="button" className="line" onClick={() => onSend(o.party)}>
              <span className="line-title">
                {o.party}に{o.left ? '残り ' : '質問を '}
                {o.count} 件送る
              </span>
              <ChevronRight className="ic-s" aria-hidden="true" />
            </button>
          </li>
        ))}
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

/**
 * あらすじ：2 行で切る。次の一手は上のカードだけ（本文の「次：」の行は出さない）。文の中の ID は題に読み替える。
 * 古いとき（書いたあとに変化がある）は畳んで「AI が書き直すまで、上のカードを見てください」の 1 行だけ（開けば古い文と書いた時刻）。
 * 見出しの横に「現状のまとめをコピー」（人に送る版。あらすじが無くても、論点があれば出す）
 */
function Story({ view }: { readonly view: View }) {
  const live = useLive();
  if (!view.story) {
    return live && view.issues.length > 0 ? (
      <section className="story story-head" aria-label="共有">
        <ReportCopy />
      </section>
    ) : null;
  }
  const text = titledText(
    view,
    view.story.text
      .split('\n')
      .filter((line) => !/^\s*次[：:]/u.test(line))
      .join('\n')
      .trim(),
  );
  const at = formatWhen(view.story.at, new Date());
  const head = (
    <div className="story-head">
      <h2 id="story-h" className="part-h">
        あらすじ
      </h2>
      <ReportCopy />
    </div>
  );
  if (view.storyBehind > 0) {
    return (
      <section className="story" aria-labelledby="story-h" data-old="">
        {head}
        <details className="fold story-old">
          <summary>AI が書き直すまで、上のカードを見てください</summary>
          <p className="story-text pre">{text}</p>
          <p className="story-at num">
            {at} に AI が書いた・このあと {view.storyBehind} 件の変化
          </p>
        </details>
      </section>
    );
  }
  return (
    <section className="story" aria-labelledby="story-h">
      {head}
      <Clamp className="story-text" text={text} />
      <p className="story-at num">{at} に AI が書いた</p>
    </section>
  );
}
