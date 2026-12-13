// 論点を足す・直す（題と章）。章は要件定義書の章（空で「その他」）。検査は zod（web/form.ts）、エラーは欄の下。

import { useState } from 'react';
import { z } from 'zod';
import type { View, ViewIssue } from '../../shared/model';
import { useRontenStore } from '../context';
import { optionalText, requiredText } from '../form';
import { chaptersOf } from '../issues';
import { Dialog } from './Dialog';
import { Field, useForm } from './Field';

const issueForm = z.object({ title: requiredText('題'), chapter: optionalText });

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
  const form = useForm(issueForm, { title, chapter });
  const save = async (fields: z.infer<typeof issueForm>) => {
    const done = await store
      .getState()
      .run(issue ? { op: 'update_issue', issue: issue.id, ...fields } : { op: 'add_issue', ...fields });
    if (done) onClose();
  };
  return (
    <Dialog title={issue ? '論点を直す' : '論点を足す'} onClose={onClose}>
      <form
        ref={form.ref}
        className="sub-form"
        aria-label={issue ? '論点を直す' : '論点を足す'}
        noValidate
        onSubmit={form.onSubmit((fields) => void save(fields))}
      >
        <Field label="題" error={form.errors.title}>
          {(c) => <input {...c} value={title} onChange={(e) => setTitle(e.target.value)} />}
        </Field>
        <Field label="章" hint="要件定義書の章。空なら「その他」" error={form.errors.chapter}>
          {(c) => (
            <>
              <input {...c} value={chapter} list="chapter-names" onChange={(e) => setChapter(e.target.value)} />
              <datalist id="chapter-names">
                {chaptersOf(view)
                  .filter((ch) => ch !== '')
                  .map((ch) => (
                    <option key={ch} value={ch} />
                  ))}
              </datalist>
            </>
          )}
        </Field>
        <div className="actions">
          <button type="submit" className="btn primary">
            {issue ? '直す' : '足す'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
