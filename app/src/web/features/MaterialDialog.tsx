// 資料の題と論点（資料を書く前に決める・読む画面の「…」の「題・論点を直す」）。本文はエディタ（MaterialEditor.tsx）。
import { useState } from 'react';
import type { IssueId } from '../../shared/ids';
import type { View } from '../../shared/model';
import { useRonten } from '../context';
import { Dialog } from './Dialog';

export interface MaterialMeta {
  readonly title: string;
  readonly issues: readonly IssueId[];
}

export function MaterialDialog({
  view,
  name,
  submit,
  initial,
  onSubmit,
  onClose,
}: {
  readonly view: View;
  /** ダイアログの題 */
  readonly name: string;
  /** 決めるボタンの言い方 */
  readonly submit: string;
  readonly initial: MaterialMeta;
  /** 決める（閉じるのは呼ぶ側） */
  readonly onSubmit: (meta: MaterialMeta) => void;
  readonly onClose: () => void;
}) {
  const pending = useRonten((s) => s.pending > 0);
  const [title, setTitle] = useState(initial.title);
  const [issues, setIssues] = useState<readonly IssueId[]>(initial.issues);
  const ok = title.trim() !== '' && !pending;
  return (
    <Dialog title={name} onClose={onClose}>
      <form
        className="sub-form"
        aria-label={name}
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) onSubmit({ title: title.trim(), issues });
        }}
      >
        <label className="field">
          <span>題</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <fieldset className="pick-list checks">
          <legend>論点</legend>
          {view.issues.map((i) => (
            <label key={i.id} className="check">
              <input
                type="checkbox"
                checked={issues.includes(i.id)}
                onChange={(e) => setIssues(e.target.checked ? [...issues, i.id] : issues.filter((x) => x !== i.id))}
              />
              {i.title}
            </label>
          ))}
        </fieldset>
        <div className="actions">
          <button type="submit" className="btn primary" disabled={!ok}>
            {submit}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
