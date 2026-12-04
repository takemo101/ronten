// タグの一覧：分類ごとの件数と、名前を変える（`rename_tag`。行き先の名前が既にあれば、まとめる）。
import { useState } from 'react';
import type { View } from '../../shared/model';
import { tagGroups } from '../derive';
import { Dialog, useRun } from './parts';

export function TagsDialog({ view, onClose }: { readonly view: View; readonly onClose: () => void }) {
  return (
    <Dialog title="タグの一覧" onClose={onClose}>
      <p className="muted">論点・質問に付いた数。名前を変えると、同じ名前のタグとはまとまります。</p>
      {tagGroups(view.tags).map((g) => (
        <section key={g.category ?? ''} className="help-part" aria-label={g.category ?? '分類なし'}>
          <h3>{g.category ?? '分類なし'}</h3>
          <ul className="plain-list">
            {g.tags.map((t) => (
              <TagRow key={t.name} name={t.name} issues={t.issues} items={t.items} />
            ))}
          </ul>
        </section>
      ))}
    </Dialog>
  );
}

function TagRow({ name, issues, items }: { readonly name: string; readonly issues: number; readonly items: number }) {
  const { live, busy, run } = useRun();
  const [editing, setEditing] = useState(false);
  const [to, setTo] = useState(name);
  return (
    <li className="tag-line">
      <span className="tag">{name}</span>
      <span className="num muted small">
        論点 {issues}・質問 {items}
      </span>
      {live && !editing ? (
        <button
          type="button"
          className="btn quiet"
          aria-label={`${name} の名前を変える`}
          onClick={() => setEditing(true)}
        >
          名前を変える
        </button>
      ) : null}
      {live && editing ? (
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const next = to.trim();
            if (next && next !== name && (await run({ op: 'rename_tag', from: name, to: next }))) setEditing(false);
          }}
        >
          <label className="field">
            <span className="sr-only">{name} の新しい名前</span>
            <input type="text" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <button type="submit" className="btn primary" disabled={busy || !to.trim() || to.trim() === name}>
            変える
          </button>
          <button type="button" className="btn quiet" onClick={() => setEditing(false)}>
            閉じる
          </button>
        </form>
      ) : null}
    </li>
  );
}
