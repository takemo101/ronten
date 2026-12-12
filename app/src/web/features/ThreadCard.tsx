// スレッドのカード（論点の列のスレッドの選び方・きょうの一覧で同じ形）：経路の印と label・AI が読んでいない印・状態・最後に動いた日時、
// 題、相手（名前と立場の色）、最後の発言の頭（だれ：文）、確認待ちの決定の数。選んでいるカードは藍の地と左の線。
// compact はきょうの一覧（論点の題を頭に。右に添え書き）。押すとそのスレッドを開く。
import { clip } from '../../shared/labels';
import type { View, ViewThread } from '../../shared/model';
import { useRontenStore } from '../context';
import { decisionOf, issueOf, personOf } from '../names';
import { formatWhen } from '../when';
import { ChannelMark, StateMark, Who } from './Marks';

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
  /** 右の添え書き（遅れの日数・最後に動いた時刻）。省くと最後に動いた日時 */
  readonly note?: string | null;
}) {
  const store = useRontenStore();
  const pending = t.decisions.filter((id) => decisionOf(view, id)?.state === 'proposed').length;
  const issue = issueOf(view, t.issue);
  const last = t.last;
  const lastName = last ? (personOf(view, last.by)?.name ?? last.name ?? 'だれか分からない人') : null;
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
        {t.unread ? (
          <span className="unread-dot" title="AI がまだ読んでいない発言があります">
            <span className="sr-only">AI が未読</span>
          </span>
        ) : null}
        <span className="grow" />
        <StateMark state={t.state} late={t.late} />
      </span>
      <span className="tcard-about">
        {compact && issue ? <span className="muted">{issue.title}　</span> : null}
        {t.about}
      </span>
      {last && !compact ? (
        <span className="tcard-last small">
          <b>{lastName}</b>：{clip(last.text.replace(/\s+/gu, ' '), 60)}
        </span>
      ) : null}
      <span className="tcard-meta small">
        {t.with.length > 0 ? (
          <span className="tcard-with">
            {t.with.map((p) => (
              <Who key={p} view={view} by={p} />
            ))}
          </span>
        ) : null}
        {pending > 0 ? <span className="pending-text">確認待ち {pending}</span> : null}
        <span className="muted tcard-note num">{note ?? formatWhen(t.activity, new Date())}</span>
      </span>
    </button>
  );
}
