// スレッドのカード（論点の列のスレッド・きょうの一覧で同じ形）：経路の印と label・状態・題・相手（名前と立場）・決定の数と確認待ち。
// compact は 1 行（きょうの一覧。右に添え書き）。押すとそのスレッドを開く。
import type { View, ViewThread } from '../../shared/model';
import { useRontenStore } from '../context';
import { decisionOf, issueOf } from '../names';
import { ChannelMark, StateMark, Who } from './parts';

export function ThreadCard({
  view,
  thread: t,
  current = false,
  compact = false,
  note = null,
}: {
  readonly view: View;
  readonly thread: ViewThread;
  /** いま開いているスレッド */
  readonly current?: boolean;
  readonly compact?: boolean;
  /** 右の添え書き（遅れの日数・最後に動いた時刻） */
  readonly note?: string | null;
}) {
  const store = useRontenStore();
  const decisions = t.decisions.flatMap((id) => decisionOf(view, id) ?? []);
  const active = decisions.filter((d) => d.state === 'active').length;
  const pending = decisions.filter((d) => d.state === 'proposed').length;
  const issue = issueOf(view, t.issue);
  return (
    <button
      type="button"
      className="tcard"
      data-compact={compact ? '' : undefined}
      aria-current={current ? 'true' : undefined}
      title={t.id}
      onClick={() => store.getState().openThread(t.id)}
    >
      <span className="tcard-top">
        <ChannelMark channel={t.channel} label={t.label} />
        {t.unread ? <span className="unread-dot" title="AI がまだ読んでいない発言があります" /> : null}
        <span className="grow" />
        <StateMark state={t.state} late={t.late} />
      </span>
      <span className="tcard-about">
        {compact && issue ? <span className="muted">{issue.title}　</span> : null}
        {t.about}
      </span>
      <span className="tcard-meta small">
        {t.with.length > 0 ? (
          <span className="tcard-with">
            {t.with.map((p) => (
              <Who key={p} view={view} by={p} />
            ))}
          </span>
        ) : null}
        {compact ? null : (
          <span className="muted">
            決定 {active}
            {pending > 0 ? <span className="pending-text">・確認待ち {pending}</span> : null}
          </span>
        )}
        {note ? <span className="muted tcard-note">{note}</span> : null}
      </span>
    </button>
  );
}
