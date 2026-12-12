// ベル（お知らせ）：ヘッダの右。右から出るシートで「AI から｜最近の変化」を切り替える（既定は AI から。新しいものがあれば数の札）。
//   AI から：AI の解説・問いへの答え・きょうの報告（新しい順・日ごと）。押すと全文、「開く ›」でその論点・スレッド（報告は きょう）へ。
//   発言について聞いた問いへの答えは、全文の頭にその発言の引用（押すとその発言へ）。
//   最近の変化：往復ごとの変化の文（新しい順・日ごと。だれ・時刻）。
// 開くと既読にする（ブラウザに覚える。状態には書かない）。この回は、開いたときに新しかったものに「新しい」の印を残す。
// live なら、頭に知らせ方（音・通知）の設定を畳んで置く。host は AI に聞く欄が無いので、答えの「開く ›」はその論点・スレッドだけ（場所の無い答えは開く先が無い）。
import { Bell as BellIcon, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { clip } from '../../shared/labels';
import { plainOf } from '../../shared/markdown';
import type { View } from '../../shared/model';
import { aiItems, type BellItem, isNewItem, isNewRound } from '../bell';
import { useAiReach, useLive, useRonten, useRontenStore } from '../context';
import { issueOf, threadOf, titledText } from '../names';
import type { BellMark } from '../seen';
import { byDay, formatClock, formatWhen } from '../when';
import { AiText, PlainText } from './AiText';
import { Dialog } from './Dialog';
import { SaidQuote } from './Marks';
import { NotifySetup } from './Notify';

/** 一度に見せる数。一覧の最後の「さらに n 件」で、次の分を足す */
const STEP = 10;

type BellTab = 'ai' | 'changes';

const KIND_LABELS: Readonly<Record<BellItem['kind'], string>> = {
  brief: 'きょうの報告',
  note: '解説',
  answer: '答え',
};

export function Bell({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const live = useLive();
  const mark = useRonten((s) => s.bell);
  const notifyOn = useRonten((s) => s.notify.sound || s.notify.popup);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<BellTab>('ai');
  // 開いたときの既読の印（既読にしたあとも、この回は「新しい」を示す）
  const [before, setBefore] = useState<BellMark | null>(null);
  const items = aiItems(view);
  const unread = items.filter((i) => isNewItem(i, mark)).length;
  const changed = view.recent.filter((r) => isNewRound(r, mark)).length;
  const label = unread > 0 ? `お知らせ（AI から 新しい ${unread} 件）` : 'お知らせ';
  const close = () => setOpen(false);
  return (
    <>
      <button
        type="button"
        className="icon-btn bell"
        aria-label={label}
        title={label}
        onClick={() => {
          setBefore(mark);
          setTab(unread === 0 && changed > 0 ? 'changes' : 'ai');
          setOpen(true);
          store.getState().markBell();
        }}
      >
        <BellIcon className="ic" aria-hidden="true" />
        {unread > 0 ? (
          <span className="bell-count num" aria-hidden="true">
            {unread > 9 ? '9+' : unread}
          </span>
        ) : changed > 0 ? (
          <span className="on-dot" aria-hidden="true" />
        ) : null}
      </button>
      {open ? (
        <Dialog title="お知らせ" variant="sheet" dismissOutside onClose={close}>
          {live ? (
            <details className="fold bell-setup">
              <summary>知らせ方（音・通知）{notifyOn ? '：オン' : ''}</summary>
              <NotifySetup project={view.project || 'ronten'} />
            </details>
          ) : null}
          <fieldset className="seg bell-switch">
            <legend className="sr-only">見るもの</legend>
            {(
              [
                ['ai', 'AI から', items.filter((i) => isNewItem(i, before)).length],
                ['changes', '最近の変化', view.recent.filter((r) => isNewRound(r, before)).length],
              ] as const
            ).map(([value, text, count]) => (
              <button key={value} type="button" aria-pressed={tab === value} onClick={() => setTab(value)}>
                {text}
                {count > 0 ? (
                  <>
                    <span className="seg-badge num" aria-hidden="true">
                      {count}
                    </span>
                    <span className="sr-only">（新しい {count} 件）</span>
                  </>
                ) : null}
              </button>
            ))}
          </fieldset>
          {tab === 'ai' ? (
            <AiTab view={view} items={items} before={before} onLeave={close} />
          ) : (
            <ChangeTab view={view} before={before} />
          )}
        </Dialog>
      ) : null}
    </>
  );
}

function AiTab({
  view,
  items,
  before,
  onLeave,
}: {
  readonly view: View;
  readonly items: readonly BellItem[];
  readonly before: BellMark | null;
  readonly onLeave: () => void;
}) {
  const [count, setCount] = useState(STEP);
  const now = new Date();
  if (items.length === 0) {
    return (
      <p className="muted">
        AI からは、まだ何もありません。AI が解説・答え・きょうの報告を書くと、ここに届き、ベルに数が付きます。
      </p>
    );
  }
  return (
    <section className="bell-list" aria-label="AI から">
      {byDay(items.slice(0, count), (i) => i.at, now).map((d) => (
        <div key={d.day} className="day-group">
          <h3 className="day-h">{d.day}</h3>
          <ol className="bell-items">
            {d.list.map((item) => (
              <BellEntry key={item.key} view={view} item={item} fresh={isNewItem(item, before)} onLeave={onLeave} />
            ))}
          </ol>
        </div>
      ))}
      <More rest={items.length - count} onMore={() => setCount(count + STEP)} />
    </section>
  );
}

/** AI からの 1 件：頭（種類・どこの話か・時刻）を押すと開閉。新しいものは開いて始める。「開く ›」でその場所へ（シートを閉じる） */
function BellEntry({
  view,
  item,
  fresh,
  onLeave,
}: {
  readonly view: View;
  readonly item: BellItem;
  readonly fresh: boolean;
  readonly onLeave: () => void;
}) {
  const store = useRontenStore();
  const ai = useAiReach() !== 'none';
  const [shown, setShown] = useState(fresh);
  const thread = threadOf(view, item.thread);
  const issue = issueOf(view, item.issue ?? thread?.issue ?? null);
  const where = thread ? `${issue ? `${issue.title} › ` : ''}${thread.about}` : issue ? issue.title : null;
  const answer = item.kind === 'answer' && ai;
  const go = () => {
    const s = store.getState();
    if (item.kind === 'brief') s.go('home');
    else if (thread) {
      s.openThread(thread.id);
      if (answer) s.openAi('thread');
    } else if (issue) {
      s.openIssue(issue.id);
      if (answer) s.openAi('issue');
    } else s.openAi('all');
    onLeave();
  };
  // 開く先が AI に聞く欄だけで、その欄が無い（host）
  const nowhere = item.kind !== 'brief' && !thread && !issue && !ai;
  return (
    <li className="bell-item" data-new={fresh ? '' : undefined}>
      <details open={shown} onToggle={(e) => setShown(e.currentTarget.open)}>
        <summary className="bell-head">
          <ChevronRight className="ic-s bell-chev" aria-hidden="true" />
          <span className="bell-kind">{KIND_LABELS[item.kind]}</span>
          {where ? <span className="bell-where">{where}</span> : null}
          {fresh ? <span className="new-mark">新しい</span> : null}
          <time className="bell-at num" dateTime={item.at} title={formatWhen(item.at, new Date())}>
            {formatClock(item.at)}
          </time>
          {shown ? null : <span className="bell-preview">{clip(titledText(view, plainOf(item.text)), 120)}</span>}
        </summary>
        <div className="bell-body">
          {item.about ? (
            <p className="bell-about small">
              <span className="muted">この発言について：</span>
              <SaidQuote view={view} message={item.about} go onLeave={onLeave} />
            </p>
          ) : null}
          <AiText view={view} text={item.text} />
          {nowhere ? null : (
            <button type="button" className="jump" onClick={go}>
              {item.kind === 'brief'
                ? 'きょうを開く'
                : thread
                  ? 'スレッドを開く'
                  : issue
                    ? '論点を開く'
                    : 'AI に聞くを開く'}
              <ChevronRight className="ic-s" aria-hidden="true" />
            </button>
          )}
        </div>
      </details>
    </li>
  );
}

/** 最近の変化（往復ごと。新しい順・日ごと）：だれ（AI・あなた）と時刻、変化の文（ID は名前・題に） */
function ChangeTab({ view, before }: { readonly view: View; readonly before: BellMark | null }) {
  const [count, setCount] = useState(STEP);
  const now = new Date();
  const rounds = view.recent.filter((r) => r.changes.length > 0 || r.message !== null);
  if (rounds.length === 0) return <p className="muted">変化の記録は、まだありません。</p>;
  return (
    <section className="bell-list" aria-label="最近の変化">
      {byDay(rounds.slice(0, count), (r) => r.at, now).map((d) => (
        <div key={d.day} className="day-group">
          <h3 className="day-h">{d.day}</h3>
          <ol className="round-list">
            {d.list.map((r) => (
              <li key={r.n} className="round" data-new={isNewRound(r, before) ? '' : undefined}>
                <p className="round-head">
                  <span className="round-by" data-by={r.by}>
                    {r.by === 'ai' ? 'AI' : 'あなた'}
                  </span>
                  <time className="num" dateTime={r.at}>
                    {formatClock(r.at)}
                  </time>
                  {isNewRound(r, before) ? <span className="new-mark">新しい</span> : null}
                </p>
                {r.message ? <p className="small">{r.message}</p> : null}
                <ul className="change-list">
                  {r.changes.map((c, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: 往復の変化の文は並びが変わらない（同じ文が並ぶことがある）
                    <li key={i}>
                      <PlainText view={view} text={c} />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </div>
      ))}
      <More rest={rounds.length - count} onMore={() => setCount(count + STEP)} />
    </section>
  );
}

function More({ rest, onMore }: { readonly rest: number; readonly onMore: () => void }) {
  if (rest <= 0) return null;
  return (
    <button type="button" className="btn quiet compact" onClick={onMore}>
      さらに {Math.min(rest, STEP)} 件
    </button>
  );
}
