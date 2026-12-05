// タグの一覧：分類ごとの件数と、名前を変える（`rename_tag`。行き先の名前が既にあれば、まとめる）。
import { useState } from 'react';
import type { View } from '../../shared/model';
import { tagGroups } from '../tags';
import { Dialog, useRun, WriteField, WriteForm } from './parts';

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
        <WriteForm
          name={`${name} の名前を変える`}
          submit="名前を変える"
          ready={to.trim() !== '' && to.trim() !== name}
          busy={busy}
          onSubmit={async () => {
            if (await run({ op: 'rename_tag', from: name, to: to.trim() })) setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        >
          <WriteField label="新しい名前" oneLine value={to} onChange={setTo} />
        </WriteForm>
      ) : null}
    </li>
  );
}
