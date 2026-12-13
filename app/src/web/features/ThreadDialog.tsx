// スレッドを足す・直す（経路・題（経路の中の名前）・何について・だれとのやり取り・原文の URL）。足すときは論点（null は未分類）へ。
// 論点を移す・決着はスレッドの頭のまま（move_thread・settle_thread）。検査は zod（web/form.ts）、エラーは欄の下。
import { useState } from 'react';
import { z } from 'zod';
import type { IssueId, PersonId, ThreadId } from '../../shared/ids';
import { CHANNEL_LABELS, CHANNELS, type Channel, type View, type ViewThread } from '../../shared/model';
import { useRonten, useRontenStore } from '../context';
import { optionalUrl, requiredText } from '../form';
import { Dialog } from './Dialog';
import { Field, FieldGroup, useForm } from './Field';

const threadForm = z.object({ about: requiredText('何について'), label: requiredText('題'), url: optionalUrl });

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
  const form = useForm(threadForm, { about, label, url });
  const name = thread ? 'スレッドを直す' : 'スレッドを足す';
  const save = async (checked: z.infer<typeof threadForm>) => {
    if (pending) return;
    const fields = { channel, ...checked, with: [...people] };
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
        ref={form.ref}
        className="sub-form"
        aria-label={name}
        noValidate
        onSubmit={form.onSubmit((v) => void save(v))}
      >
        <Field label="何について" error={form.errors.about}>
          {(c) => <input {...c} value={about} onChange={(e) => setAbout(e.target.value)} />}
        </Field>
        <div className="record-fields">
          <Field label="経路" error={undefined}>
            {(c) => (
              <select
                {...c}
                value={channel}
                onChange={(e) => setChannel(CHANNELS.find((ch) => ch === e.target.value) ?? channel)}
              >
                {CHANNELS.map((ch) => (
                  <option key={ch} value={ch}>
                    {CHANNEL_LABELS[ch]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="題" hint="経路の中の名前（チャンネル・件名など）" error={form.errors.label}>
            {(c) => <input {...c} value={label} onChange={(e) => setLabel(e.target.value)} />}
          </Field>
        </div>
        <FieldGroup legend="だれとのやり取り" hint="省けます" error={undefined} className="pick-list">
          <div className="checks">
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
          </div>
        </FieldGroup>
        <Field label="原文の URL" hint="省けます" error={form.errors.url}>
          {(c) => (
            <input
              {...c}
              type="url"
              inputMode="url"
              placeholder="https://"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          )}
        </Field>
        <div className="actions">
          <button type="submit" className="btn primary" aria-busy={pending}>
            {thread ? '直す' : '足す'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
