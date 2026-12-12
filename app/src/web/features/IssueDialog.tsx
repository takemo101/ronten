// 論点を足す・直す（題と章）。章は要件定義書の章（空で「その他」）。
import { useState } from 'react';
import type { View, ViewIssue } from '../../shared/model';
import { useRontenStore } from '../context';
import { chaptersOf } from '../issues';
import { Dialog } from './Dialog';

export function IssueDialog({
  view,
  issue,
  onClose,
}: {
  readonly view: View;
  /** 直す論点（null は足す） */
  readonly issue: ViewIssue | null;
  readonly onClose: () => void;
}) {
  const store = useRontenStore();
  const [title, setTitle] = useState(issue?.title ?? '');
  const [chapter, setChapter] = useState(issue?.chapter ?? '');
  const ok = title.trim() !== '';
  const save = async () => {
    const fields = { title: title.trim(), chapter: chapter.trim() === '' ? null : chapter.trim() };
    const done = await store
      .getState()
      .run(issue ? { op: 'update_issue', issue: issue.id, ...fields } : { op: 'add_issue', ...fields });
    if (done) onClose();
  };
  return (
    <Dialog title={issue ? '論点を直す' : '論点を足す'} onClose={onClose}>
      <form
        className="sub-form"
        aria-label={issue ? '論点を直す' : '論点を足す'}
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) void save();
        }}
      >
        <label className="field">
          <span>題</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-head">
            章<span className="field-hint">要件定義書の章。空なら「その他」</span>
          </span>
          <input value={chapter} list="chapter-names" onChange={(e) => setChapter(e.target.value)} />
          <datalist id="chapter-names">
            {chaptersOf(view)
              .filter((c) => c !== '')
              .map((c) => (
                <option key={c} value={c} />
              ))}
          </datalist>
        </label>
        <div className="actions">
          <button type="submit" className="btn primary" disabled={!ok}>
            {issue ? '直す' : '足す'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
