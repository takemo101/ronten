// 人：名簿の表（名前・所属・役割・立場・決裁者・別名・スレッド数・合意した決定）・人を足す・直す（シート）・
// だれか分からない発言者（既存の人に結ぶ・人に足す）。発言者・合意の相手を、名前と立場で示すための名簿。
import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import type { PersonId } from '../../shared/ids';
import { PERSON_SIDE_LABELS, PERSON_SIDES, type PersonSide, type View, type ViewPerson } from '../../shared/model';
import { useCanAct, useRontenStore } from '../context';
import { requiredText } from '../form';
import { sourceText } from '../names';
import { Dialog } from './Dialog';
import { Field, useForm } from './Field';
import { Who } from './Marks';

export function PeoplePage({ view }: { readonly view: View }) {
  const can = useCanAct();
  const [editing, setEditing] = useState<ViewPerson | 'new' | null>(null);
  return (
    <div className="page">
      <div className="page-head row-head">
        <h2 className="page-title">人</h2>
        {can ? (
          <button type="button" className="btn second compact" onClick={() => setEditing('new')}>
            <Plus className="ic-s" aria-hidden="true" />
            人を足す
          </button>
        ) : null}
      </div>
      <p className="muted small">
        発言者・合意の相手を、名前と立場で示すための名簿です。AI は取り込むとき、別名（Slack の表示名・QA
        表の回答者欄・メールの差出人）からだれの発言かを決めます。
      </p>
      <div className="table-wrap">
        <table className="table people-table">
          <thead>
            <tr>
              <th>名前・所属・役割</th>
              <th>立場</th>
              <th>別名</th>
              <th className="num-col">スレッド</th>
              <th className="num-col">合意した決定</th>
              {can ? <th aria-label="操作" /> : null}
            </tr>
          </thead>
          <tbody>
            {view.people.map((p) => (
              <tr key={p.id} title={p.id}>
                <td>
                  <Who view={view} by={p.id} detail />
                </td>
                <td>{PERSON_SIDE_LABELS[p.side]}</td>
                <td className="small muted">{p.aliases.join('・')}</td>
                <td className="num-col num">{p.threads}</td>
                <td className="num-col num">{p.agreed}</td>
                {can ? (
                  <td>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`${p.name}を直す`}
                      title="直す"
                      onClick={() => setEditing(p)}
                    >
                      <Pencil className="ic-s" aria-hidden="true" />
                    </button>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {view.unknownSpeakers.length > 0 ? (
        <section className="part" aria-label="だれか分からない発言者">
          <h3 className="part-h">
            だれか分からない発言者 <span className="num muted">{view.unknownSpeakers.length}</span>
          </h3>
          <ul className="plain-list">
            {view.unknownSpeakers.map((s) => (
              <li key={s.name} className="card speaker-card">
                <p>
                  <b>{s.name}</b>
                  <span className="muted small">
                    （{s.count} 件・
                    {s.threads
                      .flatMap((id) => {
                        const t = view.threads.find((x) => x.id === id);
                        return t ? [sourceText(t)] : [];
                      })
                      .join('・')}
                    ）
                  </span>
                </p>
                <SpeakerActions view={view} name={s.name} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {editing ? (
        <PersonDialog view={view} person={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      ) : null}
    </div>
  );
}

/** だれか分からない発言者を、既存の人に結ぶ（別名に足す）か、新しく人に足す */
export function SpeakerActions({
  view,
  name,
  primary = false,
}: {
  readonly view: View;
  readonly name: string;
  readonly primary?: boolean;
}) {
  const store = useRontenStore();
  const can = useCanAct();
  const [person, setPerson] = useState<PersonId | ''>('');
  const [adding, setAdding] = useState(false);
  if (!can) return null;
  return (
    <div className="actions speaker-actions">
      <label className="inline-field">
        <span className="sr-only">「{name}」を結ぶ人</span>
        <select value={person} onChange={(e) => setPerson(view.people.find((p) => p.id === e.target.value)?.id ?? '')}>
          <option value="">名簿の人を選ぶ</option>
          {view.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.org === '' ? '' : `（${p.org}）`}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className={primary ? 'btn primary' : 'btn second'}
        disabled={person === ''}
        onClick={() => {
          if (person !== '') void store.getState().run({ op: 'link_speaker', name, person });
        }}
      >
        人に結ぶ
      </button>
      <button type="button" className="btn quiet" onClick={() => setAdding(true)}>
        名簿に足す
      </button>
      {adding ? <PersonDialog view={view} person={null} name={name} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

/** 別名の欄の文を並びに（改行か「、」「,」で区切る） */
const aliasesOf = (text: string): string[] =>
  text
    .split(/[\n、,，]/u)
    .map((s) => s.trim())
    .filter((s) => s !== '');

const personForm = z.object({ name: requiredText('名前') });

/** 人を足す・直すシート */
function PersonDialog({
  view,
  person,
  name = '',
  onClose,
}: {
  readonly view: View;
  /** 直す人（null は足す） */
  readonly person: ViewPerson | null;
  /** 足すときの名前の初め（だれか分からない発言者から） */
  readonly name?: string;
  readonly onClose: () => void;
}) {
  const store = useRontenStore();
  const [form, setForm] = useState({
    name: person?.name ?? name,
    org: person?.org ?? '',
    role: person?.role ?? '',
    side: person?.side ?? ('client' as PersonSide),
    decider: person?.decider ?? false,
    aliases: person?.aliases.join('\n') ?? '',
  });
  // あなた（me）は 1 人だけ：ほかの人が me なら選べない
  const meTaken = view.people.some((p) => p.side === 'me' && p.id !== person?.id);
  const checked = useForm(personForm, { name: form.name });
  const save = async (name: string) => {
    const fields = {
      name,
      org: form.org.trim(),
      role: form.role.trim(),
      side: form.side,
      decider: form.decider,
      aliases: aliasesOf(form.aliases),
    };
    const done = await store
      .getState()
      .run(person ? { op: 'update_person', person: person.id, ...fields } : { op: 'add_person', ...fields });
    if (done) onClose();
  };
  return (
    <Dialog title={person ? `${person.name}を直す` : '人を足す'} variant="sheet" onClose={onClose}>
      <form
        ref={checked.ref}
        className="sub-form"
        aria-label={person ? '人を直す' : '人を足す'}
        noValidate
        onSubmit={checked.onSubmit((v) => void save(v.name))}
      >
        <Field label="名前" error={checked.errors.name}>
          {(c) => <input {...c} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
        </Field>
        <Field label="所属" hint="省けます" error={undefined}>
          {(c) => (
            <input
              {...c}
              value={form.org}
              placeholder="例：発注元・生涯学習課"
              onChange={(e) => setForm({ ...form, org: e.target.value })}
            />
          )}
        </Field>
        <Field label="役割" hint="省けます" error={undefined}>
          {(c) => (
            <input
              {...c}
              value={form.role}
              placeholder="例：課長"
              onChange={(e) => setForm({ ...form, role: e.target.value })}
            />
          )}
        </Field>
        <Field label="立場" error={undefined}>
          {(c) => (
            <select
              {...c}
              value={form.side}
              onChange={(e) => setForm({ ...form, side: PERSON_SIDES.find((s) => s === e.target.value) ?? form.side })}
            >
              {PERSON_SIDES.map((s) => (
                <option key={s} value={s} disabled={s === 'me' && meTaken}>
                  {PERSON_SIDE_LABELS[s]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <label className="check">
          <input
            type="checkbox"
            checked={form.decider}
            onChange={(e) => setForm({ ...form, decider: e.target.checked })}
          />
          決裁者
        </label>
        <Field label="別名" hint="1 行に 1 つ（Slack の表示名・回答者欄の書き方・メールの差出人）" error={undefined}>
          {(c) => (
            <textarea {...c} value={form.aliases} onChange={(e) => setForm({ ...form, aliases: e.target.value })} />
          )}
        </Field>
        <div className="actions">
          <button type="submit" className="btn primary">
            {person ? '直す' : '足す'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
