// きょう（ホーム）：AI から（きょうの報告。古ければ添え書き）→ あなたの確認（結論の案・決定の案・だれか分からない発言者のカード）→
// 点検（機械で見つけたもの。AI が直すので人のボタンは置かない。無ければ出さない）→
// AI が削除したもの（新しい順に数件。戻せる。ほかは「表示」の「削除したもの」）→
// 送る文の下書き → 返事が遅れているスレッド → 最近動いたスレッド。主ボタン（塗り）は先頭のカードの 1 つだけ。
// まだ何も取り込んでいなければ、エージェントに言うこと（コピーできる）。host（ホスト型）では、AI とエージェントの話を
// 「手元で取り込むと AI が受け取ります」の言い方にする（ホストの画面からはエージェントに言えない）。
import { X } from 'lucide-react';
import { LINT_KIND_LABELS } from '../../shared/labels';
import type { View, ViewLint, ViewTodo } from '../../shared/model';
import { useHost, useRonten, useRontenStore } from '../context';
import { decisionOf, issueOf } from '../names';
import { daysSince, lateThreads, pendingDrafts, recentThreads } from '../today';
import { formatWhen } from '../when';
import { AiText } from './AiText';
import { ConclusionCard } from './Conclusion';
import { CopyButton } from './Copy';
import { DecisionCard } from './Decision';
import { DraftCard } from './Messages';
import { NotifyHint } from './Notify';
import { SpeakerActions } from './PeoplePage';
import { ThreadCard } from './ThreadCard';
import { TrashRow } from './TrashDialog';

/** きょうに出す、AI が削除したものの数（ほかは「表示」の「削除したもの」） */
const AI_TRASH_SHOWN = 5;

/** 何も取り込んでいないとき、エージェントに言うこと */
const START_SAY: readonly string[] = [
  'QA表と Slack から取り込んで',
  'Backlog の課題とコメントを取り込んで',
  '資料を読んで、論点とスレッドを作って',
];

export function HomePage({ view }: { readonly view: View }) {
  const drafts = pendingDrafts(view);
  const late = lateThreads(view);
  const recent = recentThreads(view);
  const aiTrash = view.trash.filter((t) => t.deleted.by === 'ai');
  const host = useHost();
  const now = new Date();
  return (
    <div className="page home">
      <Intro />
      <NotifyHint />
      <Brief view={view} />
      <section className="part" aria-label="あなたの確認">
        <h2 className="part-h">
          あなたの確認 <span className="num muted">{view.todo.length}</span>
        </h2>
        {view.todo.length > 0 ? (
          <ul className="plain-list todo-list">
            {view.todo.map((t, n) => (
              <li key={`${t.kind}:${t.issue}:${t.decision}:${t.name}`}>
                <TodoCard view={view} todo={t} primary={n === 0} />
              </li>
            ))}
          </ul>
        ) : view.threads.length > 0 ? (
          <p className="muted">確かめることはありません。</p>
        ) : null}
      </section>
      {view.lint.length > 0 ? (
        <section className="part" aria-label="点検">
          <h2 className="part-h">
            点検 <span className="num muted">{view.lint.length}</span>
          </h2>
          <p className="small muted">
            {host
              ? '手元で取り込むと、AI が次の往復で読み直して直します。'
              : 'AI が次の往復で読み直して直します。決めることがあれば、AI が聞きます。'}
          </p>
          <ul className="plain-list tight">
            {view.lint.map((l) => (
              <li key={`${l.kind}:${l.target}`}>
                <LintCard view={view} item={l} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {aiTrash.length > 0 ? (
        <section className="part" aria-label="AI が削除したもの">
          <h2 className="part-h">
            AI が削除したもの <span className="num muted">{aiTrash.length}</span>
          </h2>
          <ul className="plain-list">
            {aiTrash.slice(0, AI_TRASH_SHOWN).map((t) => (
              <TrashRow key={`${t.kind}:${t.id}`} item={t} />
            ))}
          </ul>
          {aiTrash.length > AI_TRASH_SHOWN ? (
            <p className="small muted">ほかはヘッダの「表示」の「削除したもの」にあります。</p>
          ) : null}
        </section>
      ) : null}
      {view.threads.length === 0 ? host ? <HostStart /> : <Start /> : null}
      {drafts.length > 0 ? (
        <section className="part" aria-label="送る文の下書き">
          <h2 className="part-h">
            送る文の下書き <span className="num muted">{drafts.length}</span>
          </h2>
          <ul className="plain-list">
            {drafts.map(({ thread, message }) => (
              <li key={message.id}>
                <DraftCard view={view} thread={thread} message={message} context />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {late.length > 0 ? (
        <section className="part" aria-label="返事が遅れているスレッド">
          <h2 className="part-h">
            返事が遅れているスレッド <span className="num muted">{late.length}</span>
          </h2>
          <ul className="plain-list tight">
            {late.map((t) => (
              <li key={t.id}>
                <ThreadCard
                  view={view}
                  thread={t}
                  compact
                  note={t.waitingSince ? `${daysSince(t.waitingSince, now)} 日返事がありません` : null}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {recent.length > 0 ? (
        <section className="part" aria-label="最近動いたスレッド">
          <h2 className="part-h">最近動いたスレッド</h2>
          <ul className="plain-list tight">
            {recent.map((t) => (
              <li key={t.id}>
                <ThreadCard view={view} thread={t} compact note={formatWhen(t.activity, now)} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/** AI から：きょうの報告（AI が往復のたびに書き直す）。書いたあとに往復が進んでいれば添え書き */
function Brief({ view }: { readonly view: View }) {
  const since = useRonten((s) => s.since);
  const { brief } = view;
  if (!brief) return null;
  const fresh = since !== null && brief.round > since;
  return (
    <section className="brief" aria-label="AI から">
      <p className="part-h">
        AI から <span className="muted">{formatWhen(brief.at, new Date())}</span>
        {fresh ? <span className="new-mark">新しい</span> : null}
      </p>
      <AiText view={view} text={brief.text} />
      {brief.behind > 0 ? (
        <p className="small muted">このあと {brief.behind} 回の往復があります。少し古いかもしれません。</p>
      ) : null}
    </section>
  );
}

function TodoCard({
  view,
  todo,
  primary,
}: {
  readonly view: View;
  readonly todo: ViewTodo;
  readonly primary: boolean;
}) {
  if (todo.kind === 'conclusion') {
    const issue = issueOf(view, todo.issue);
    return issue ? <ConclusionCard view={view} issue={issue} primary={primary} context /> : null;
  }
  if (todo.kind === 'decision') {
    const decision = decisionOf(view, todo.decision);
    return decision ? <DecisionCard view={view} decision={decision} primary={primary} context /> : null;
  }
  const speaker = view.unknownSpeakers.find((s) => s.name === todo.name);
  return (
    <article className="card speaker-card" aria-label="だれか分からない発言者">
      <p className="card-head">だれか分からない発言者</p>
      <p>
        <b>{todo.name}</b>
        {speaker ? <span className="muted small">（{speaker.count} 件の発言）</span> : null}
      </p>
      <p className="small muted">名簿の人に結ぶと、その名前の発言がその人の発言になります（別名に足します）。</p>
      <SpeakerActions view={view} name={todo.name ?? ''} primary={primary} />
    </article>
  );
}

/** 点検の 1 項目：種類と、対象（押すとその資料・決定の根拠の発言へ）・理由（指す先は押せる） */
function LintCard({ view, item }: { readonly view: View; readonly item: ViewLint }) {
  return (
    <article className="card lint-card" aria-label={LINT_KIND_LABELS[item.kind]}>
      <p className="card-head">{LINT_KIND_LABELS[item.kind]}</p>
      <AiText view={view} text={`${item.target}：${item.reasons.join('・')}`} />
    </article>
  );
}

/** まだ何も取り込んでいない：エージェントに言うこと */
function Start() {
  return (
    <section className="card start" aria-label="はじめる">
      <p className="card-head">まだやり取りを取り込んでいません</p>
      <p className="small muted">エージェントに、こう言ってください。</p>
      <ul className="say-list">
        {START_SAY.map((s) => (
          <li key={s}>
            <span className="say">『{s}』</span>
            <CopyButton text={s} label="コピー" name={`『${s}』をコピー`} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** host：まだ何も写っていない（取り込むのは手元） */
function HostStart() {
  return (
    <section className="card start" aria-label="はじめる">
      <p className="card-head">まだやり取りがありません</p>
      <p className="small muted">手元で取り込んで host publish すると、ここに出ます。</p>
    </section>
  );
}

/** はじめに（初めて開いたときだけ。閉じたら二度と出さない） */
function Intro() {
  const store = useRontenStore();
  const intro = useRonten((s) => s.intro);
  const host = useHost();
  if (!intro) return null;
  return (
    <section className="intro" aria-label="はじめに">
      {host ? (
        <p>
          チームで共有している写しです。AI
          が読み取った決定の案・結論の案を「きょう」のカードで確かめ、会議で言われたことを記録できます。
          したことは共有の写しに入り、手元で取り込むと AI が受け取ります。
        </p>
      ) : (
        <p>
          AI
          が客先とのやり取りを取り込み、決まったことを読み取って案を出します。あなたは「きょう」のカードで確かめるだけです。
          確かめたことは、エージェントが次に受け取ります。
        </p>
      )}
      <button
        type="button"
        className="icon-btn"
        aria-label="はじめにを閉じる"
        title="閉じる"
        onClick={() => store.getState().closeIntro()}
      >
        <X className="ic-s" aria-hidden="true" />
      </button>
    </section>
  );
}
