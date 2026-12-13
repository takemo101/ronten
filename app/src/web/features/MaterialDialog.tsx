// 資料の題と論点（資料を書く前に決める・読む画面の「…」の「題・論点を直す」）。本文はエディタ（MaterialEditor.tsx）。
import { useState } from 'react';
import { z } from 'zod';
import type { IssueId } from '../../shared/ids';
import type { View } from '../../shared/model';
import { useRonten } from '../context';
import { requiredText } from '../form';
import { Dialog } from './Dialog';
import { Field, FieldGroup, useForm } from './Field';

const materialForm = z.object({ title: requiredText('題') });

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
  const form = useForm(materialForm, { title });
  return (
    <Dialog title={name} onClose={onClose}>
      <form
        ref={form.ref}
        className="sub-form"
        aria-label={name}
        noValidate
        onSubmit={form.onSubmit((v) => {
          if (!pending) onSubmit({ title: v.title, issues });
        })}
      >
        <Field label="題" error={form.errors.title}>
          {(c) => <input {...c} value={title} onChange={(e) => setTitle(e.target.value)} />}
        </Field>
        <FieldGroup legend="論点" hint="省けます" error={undefined} className="pick-list">
          <div className="checks">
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
          </div>
        </FieldGroup>
        <div className="actions">
          <button type="submit" className="btn primary" aria-busy={pending}>
            {submit}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
