// スレッドを足す・直す（経路・題（経路の中の名前）・何について・だれとのやり取り・原文の URL）。足すときは論点（null は未分類）へ。
// 論点を移す・決着はスレッドの頭のまま（move_thread・settle_thread）。
import { useState } from 'react';
import type { IssueId, PersonId, ThreadId } from '../../shared/ids';
import { CHANNEL_LABELS, CHANNELS, type Channel, type View, type ViewThread } from '../../shared/model';
import { useRonten, useRontenStore } from '../context';
import { Dialog } from './Dialog';

export function ThreadDialog({
  view,
  thread,
  issue = null,
  onClose,
}: {
  readonly view: View;
  /** 直すスレッド（null は足す） */
  readonly thread: ViewThread | null;
  /** 足す先の論点（null は未分類） */
  readonly issue?: IssueId | null;
  /** 閉じる（足したときは、足したスレッド） */
  readonly onClose: (added?: ThreadId) => void;
}) {
  const store = useRontenStore();
  const pending = useRonten((s) => s.pending > 0);
  const [channel, setChannel] = useState<Channel>(thread?.channel ?? 'meeting');
  const [label, setLabel] = useState(thread?.label ?? '');
  const [about, setAbout] = useState(thread?.about ?? '');
  const [people, setPeople] = useState<readonly PersonId[]>(thread?.with ?? []);
  const [url, setUrl] = useState(thread?.url ?? '');
  const ok = about.trim() !== '' && label.trim() !== '' && !pending;
  const name = thread ? 'スレッドを直す' : 'スレッドを足す';
  const save = async () => {
    const fields = {
      channel,
      label: label.trim(),
      about: about.trim(),
      with: [...people],
      url: url.trim() === '' ? null : url.trim(),
    };
    const before = new Set(store.getState().view?.threads.map((t) => t.id));
    const done = await store
      .getState()
      .run(thread ? { op: 'update_thread', thread: thread.id, ...fields } : { op: 'add_thread', issue, ...fields });
    if (!done) return;
    onClose(thread ? undefined : store.getState().view?.threads.find((t) => !before.has(t.id))?.id);
  };
  return (
    <Dialog title={name} onClose={() => onClose()}>
      <form
        className="sub-form"
        aria-label={name}
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) void save();
        }}
      >
        <label className="field">
          <span>何について</span>
          <input value={about} onChange={(e) => setAbout(e.target.value)} />
        </label>
        <div className="record-fields">
          <label className="field">
            <span>経路</span>
            <select value={channel} onChange={(e) => setChannel(CHANNELS.find((c) => c === e.target.value) ?? channel)}>
              {CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {CHANNEL_LABELS[c]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-head">
              題<span className="field-hint">経路の中の名前（チャンネル・件名など）</span>
            </span>
            <input value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
        </div>
        <fieldset className="pick-list checks">
          <legend>だれとのやり取り</legend>
          {view.people.map((p) => (
            <label key={p.id} className="check">
              <input
                type="checkbox"
                checked={people.includes(p.id)}
                onChange={(e) => setPeople(e.target.checked ? [...people, p.id] : people.filter((x) => x !== p.id))}
              />
              {p.name}
              {p.org === '' ? '' : `（${p.org}）`}
            </label>
          ))}
        </fieldset>
        <label className="field">
          <span>原文の URL</span>
          <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        <div className="actions">
          <button type="submit" className="btn primary" disabled={!ok}>
            {thread ? '直す' : '足す'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
