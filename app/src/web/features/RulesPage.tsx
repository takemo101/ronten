// ルール：AI が守る、この案件の作業の約束（案件の中身の「決まり」とは別）。提案中（効かせる／却下）・効いているもの（やめる）・
// 過去のもの（畳む）。AI は提案だけ、効かせるのは人。空の節は出さない（全部空なら 1 文だけ）。
import type { Rule, View } from '../../shared/model';
import { formatWhen } from '../when';
import { useRun } from './parts';

export function RulesPage({ view }: { readonly view: View }) {
  const { rules } = view;
  const proposed = rules.filter((r) => r.status === 'proposed');
  const active = rules.filter((r) => r.status === 'active');
  const past = rules.filter((r) => r.status === 'rejected' || r.status === 'retired');
  const now = new Date();

  return (
    <div className="page rules">
      <header className="page-head">
        <h2 className="page-title">ルール</h2>
        <p className="muted">
          AI が守る、この案件の作業の約束。AI は案を出すだけで、あなたが効かせたものだけが効きます。
        </p>
      </header>
      {rules.length === 0 ? (
        <p className="muted">まだルールはありません。AI が作業の約束を提案すると、ここに出ます。</p>
      ) : null}
      {proposed.length > 0 ? (
        <section className="part" aria-labelledby="rules-proposed">
          <h3 id="rules-proposed" className="part-h">
            案（{proposed.length}）
          </h3>
          <RuleList rules={proposed} now={now} />
        </section>
      ) : null}
      {active.length > 0 ? (
        <section className="part" aria-labelledby="rules-active">
          <h3 id="rules-active" className="part-h">
            効いているもの（{active.length}）
          </h3>
          <RuleList rules={active} now={now} />
        </section>
      ) : null}
      {past.length > 0 ? (
        <details className="fold part">
          <summary>却下・やめたもの（{past.length}）</summary>
          <RuleList rules={past} now={now} />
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

/** ルールの行：文・理由の下に、小さい行（状態・日時・ID は終わり）。主ボタン（効かせる）は、いちばん上の案だけ塗る */
function RuleList({ rules, now }: { readonly rules: readonly Rule[]; readonly now: Date }) {
  const { live, busy, run } = useRun();
  return (
    <ul className="plain-list rule-list">
      {rules.map((r, n) => (
        <li key={r.id} className="rule" data-status={r.status}>
          <p className="pre">{r.text}</p>
          {r.why ? <p className="small muted pre">理由：{r.why}</p> : null}
          <p className="small muted">
            <span>{STATUS_TEXT[r.status]}</span>
            <span className="num">・{formatWhen(r.decidedAt ?? r.created, now)}・</span>
            <span className="id">{r.id}</span>
          </p>
          {live && r.status === 'proposed' ? (
            <div className="actions">
              <button
                type="button"
                className={n === 0 ? 'btn primary compact' : 'btn second compact'}
                disabled={busy}
                onClick={() => void run({ op: 'approve_rule', rule: r.id })}
              >
                効かせる
              </button>
              <button
                type="button"
                className="btn quiet compact"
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
                className="btn quiet compact"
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
