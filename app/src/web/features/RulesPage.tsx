// ルール：AI が守る決まり。提案中（効かせる／却下）・効いているもの（やめる）・過去のもの（畳む）。AI は提案だけ、効かせるのは人。
import type { Rule, View } from '../../shared/model';
import { formatAt } from '../derive';
import { useRun } from './parts';

export function RulesPage({ view }: { readonly view: View }) {
  const { rules } = view;
  const proposed = rules.filter((r) => r.status === 'proposed');
  const active = rules.filter((r) => r.status === 'active');
  const past = rules.filter((r) => r.status === 'rejected' || r.status === 'retired');

  return (
    <div className="page rules">
      <header className="page-head">
        <h2 className="page-title">ルール</h2>
        <p className="muted">AI が守る決まり。AI は案を出すだけで、あなたが効かせたものだけが効きます。</p>
      </header>
      <section className="part" aria-labelledby="rules-proposed">
        <h3 id="rules-proposed" className="part-h">
          案（{proposed.length}）
        </h3>
        <RuleList rules={proposed} empty="案はありません。" />
      </section>
      <section className="part" aria-labelledby="rules-active">
        <h3 id="rules-active" className="part-h">
          効いているもの（{active.length}）
        </h3>
        <RuleList rules={active} empty="効いているルールはありません。" />
      </section>
      {past.length > 0 ? (
        <details className="fold part">
          <summary>却下・やめたもの（{past.length}）</summary>
          <RuleList rules={past} empty="" />
        </details>
      ) : null}
    </div>
  );
}

const STATUS_TEXT: Readonly<Record<Rule['status'], string>> = {
  proposed: '案',
  active: '効いている',
  rejected: '却下',
  retired: 'やめた',
};

function RuleList({ rules, empty }: { readonly rules: readonly Rule[]; readonly empty: string }) {
  const { live, busy, run } = useRun();
  if (rules.length === 0) return empty ? <p className="muted">{empty}</p> : null;
  return (
    <ul className="plain-list rule-list">
      {rules.map((r) => (
        <li key={r.id} className="rule" data-status={r.status}>
          <p className="small muted">
            <span>{STATUS_TEXT[r.status]}</span>
            <span className="num">・{formatAt(r.decidedAt ?? r.created)}・</span>
            <span className="id">{r.id}</span>
          </p>
          <p className="pre">{r.text}</p>
          {r.why ? <p className="small muted pre">理由：{r.why}</p> : null}
          {live && r.status === 'proposed' ? (
            <div className="actions">
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => void run({ op: 'approve_rule', rule: r.id })}
              >
                効かせる
              </button>
              <button
                type="button"
                className="btn second"
                disabled={busy}
                onClick={() => void run({ op: 'reject_rule', rule: r.id })}
              >
                却下
              </button>
            </div>
          ) : null}
          {live && r.status === 'active' ? (
            <div className="actions">
              <button
                type="button"
                className="btn quiet"
                disabled={busy}
                onClick={() => void run({ op: 'retire_rule', rule: r.id })}
              >
                やめる
              </button>
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
