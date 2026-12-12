// 人・経路・状態の札と、パンくず・引用の印：人の札（立場の色）・合意した人・経路の印・スレッドの状態・パンくず（論点 › スレッド）・
// 決定の根拠の文の印。
import type { PersonId } from '../../shared/ids';
import { CHANNEL_LABELS, type Channel, THREAD_STATE_LABELS, type ThreadState, type View } from '../../shared/model';
import { useRontenStore } from '../context';
import { issueOf, personDetail, personOf, SIDE_TEXT, sideOf, withText } from '../names';

/**
 * 人の札：立場の色の点と名前（`detail` で所属・役割・決裁者も）。名簿に無い発言者は灰色で、取り込んだ名前のまま。
 * `ai` は AI の文（点線の色）
 */
export function Who({
  view,
  by,
  name = null,
  detail = false,
  ai = false,
}: {
  readonly view: View;
  readonly by: PersonId | null;
  readonly name?: string | null;
  readonly detail?: boolean;
  readonly ai?: boolean;
}) {
  if (ai) {
    return (
      <span className="who" data-side="ai">
        <span className="who-dot" aria-hidden="true" />
        <b>AI</b>
      </span>
    );
  }
  const person = personOf(view, by);
  const side = sideOf(person);
  const extra = person ? personDetail(person) : '';
  return (
    <span className="who" data-side={side} title={person ? `${person.id}・${SIDE_TEXT[side]}` : SIDE_TEXT[side]}>
      <span className="who-dot" aria-hidden="true" />
      <b>{person?.name ?? name ?? 'だれか分からない'}</b>
      {detail && extra !== '' ? <span className="who-role">{extra}</span> : null}
      {person === null ? <span className="who-role">名簿に無い</span> : null}
    </span>
  );
}

/** 合意した人（名前と所属・役割・決裁者） */
export function Agreed({ view, people }: { readonly view: View; readonly people: readonly PersonId[] }) {
  if (people.length === 0) return null;
  return (
    <span className="agreed">
      <span className="agreed-label">合意</span>
      {people.map((p) => (
        <Who key={p} view={view} by={p} detail />
      ))}
    </span>
  );
}

const CHANNEL_MARKS: Readonly<Record<Channel, string>> = {
  qa: 'Q',
  backlog: 'B',
  slack: 'S',
  mail: 'M',
  meeting: '会',
  chat: 'C',
  doc: '資',
  other: '他',
};

/** 経路の印と label（`Backlog LIB-12`） */
export function ChannelMark({ channel, label }: { readonly channel: Channel; readonly label: string }) {
  return (
    <span className="ch" data-ch={channel}>
      <span className="ch-ic" aria-hidden="true">
        {CHANNEL_MARKS[channel]}
      </span>
      <span className="ch-name">
        {CHANNEL_LABELS[channel]} {label}
      </span>
    </span>
  );
}

/** スレッドの状態の札（返事待ちで遅れていれば「n 日」を添える） */
export function StateMark({ state, late = false }: { readonly state: ThreadState; readonly late?: boolean }) {
  return (
    <span className="st" data-st={late ? 'late' : state}>
      {THREAD_STATE_LABELS[state]}
      {late ? '（遅れ）' : ''}
    </span>
  );
}

/** パンくず：論点 › スレッド（押すとそこを開く）。スレッドが未分類なら「未分類」 */
export function Crumb({
  view,
  issue,
  thread,
}: {
  readonly view: View;
  readonly issue: string | null;
  readonly thread: string | null;
}) {
  const store = useRontenStore();
  const i = issueOf(view, issue);
  const t = view.threads.find((x) => x.id === thread) ?? null;
  const people = t ? withText(view, t) : '';
  return (
    <p className="crumb">
      {i ? (
        <button type="button" className="crumb-link" title={i.id} onClick={() => store.getState().openIssue(i.id)}>
          {i.title}
        </button>
      ) : (
        <span className="muted">未分類</span>
      )}
      {t ? (
        <>
          <span aria-hidden="true"> › </span>
          <button type="button" className="crumb-link" title={t.id} onClick={() => store.getState().openThread(t.id)}>
            {CHANNEL_LABELS[t.channel]} {t.label}
            {people === '' ? '' : `（${people}）`}
          </button>
        </>
      ) : null}
    </p>
  );
}

/** 本文の中の引用（決定の根拠の文）に印を付けて、文字のまま描く。見つからなければ本文だけ */
export function Quoted({ text, quote }: { readonly text: string; readonly quote: string | null }) {
  const at = quote ? text.indexOf(quote) : -1;
  if (!quote || at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark>{quote}</mark>
      {text.slice(at + quote.length)}
    </>
  );
}
