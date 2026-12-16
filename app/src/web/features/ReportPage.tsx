// まとめ：「一覧｜図」。一覧は案件の要件定義書（「社内向け｜客先に出す版」・コピー（Markdown）・保存（.md））。shared の
// requirementsDoc で組み、画面に描く（概要・関係者・章ごとの要件の表・次期と対象外・未決事項・変更の記録）。要件・論点を押すと、
// その論点・スレッドへ。図は論点と章のつながり（IssueMap）。見るだけの画面でも同じ（view から組むので、サーバーに聞かない）。
import { Download } from 'lucide-react';
import type { ReportOpen, ReportRequirement, View } from '../../shared/model';
import { requirementsDoc } from '../../shared/report';
import { renderReport } from '../../shared/reportMarkdown';
import { useRonten, useRontenStore } from '../context';
import { decisionOf, issueOf } from '../names';
import type { Audience, ReportView } from '../store';
import { formatSaid } from '../when';
import { AiText } from './AiText';
import { CopyButton } from './Copy';
import { IssueMap } from './IssueMap';

const VIEWS: readonly { readonly value: ReportView; readonly label: string }[] = [
  { value: 'list', label: '一覧' },
  { value: 'map', label: '図' },
];

const AUDIENCES: readonly { readonly value: Audience; readonly label: string }[] = [
  { value: 'team', label: '社内向け' },
  { value: 'client', label: '客先に出す版' },
];

const OPEN_LABELS: Readonly<Record<ReportOpen['state'], string>> = {
  proposed: '結論の案（確認待ち）',
  none: '結論がまだ',
  review: '見直し（確定のあとに決定が変わった）',
};

/** Markdown をファイルに保存する（ブラウザのダウンロード） */
function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  // 押したあとすぐ消すと、ダウンロードが始まらないブラウザがある：次の機会に消す
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function ReportPage({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const shown = useRonten((s) => s.reportView);
  return (
    <div className="page report">
      <div className="page-head row-head">
        <h2 className="page-title">案件のまとめ</h2>
        <fieldset className="seg" aria-label="まとめの見せ方">
          {VIEWS.map((v) => (
            <button
              key={v.value}
              type="button"
              aria-pressed={shown === v.value}
              onClick={() => store.getState().setReportView(v.value)}
            >
              {v.label}
            </button>
          ))}
        </fieldset>
      </div>
      {shown === 'map' ? (
        <>
          <p className="small muted">
            論点と章のつながりです。点の形が結論の進み具合、線は論点どうしの関連と章の所属です。点を押すと中身を、章を押すとその章の論点を見られます。
          </p>
          <IssueMap view={view} />
        </>
      ) : (
        <Requirements view={view} />
      )}
    </div>
  );
}

/** 要件定義書（社内向け｜客先に出す版・コピー・保存） */
function Requirements({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const audience = useRonten((s) => s.audience);
  const doc = requirementsDoc(view, audience);
  const markdown = renderReport(doc);
  const file = `${view.project || 'ronten'}-要件定義書${audience === 'client' ? '-客先提出版' : ''}.md`;
  const now = new Date();
  const requirements = (rows: readonly ReportRequirement[]) => <RequirementTable view={view} rows={rows} />;
  return (
    <>
      <div className="row-head report-tools-row">
        <fieldset className="seg" aria-label="だれに出すか">
          {AUDIENCES.map((a) => (
            <button
              key={a.value}
              type="button"
              aria-pressed={audience === a.value}
              onClick={() => store.getState().setAudience(a.value)}
            >
              {a.label}
            </button>
          ))}
        </fieldset>
        <span className="report-tools">
          <CopyButton text={markdown} label="コピー" name="まとめをコピー" />
          <button type="button" className="btn second compact" onClick={() => download(file, markdown)}>
            <Download className="ic-s" aria-hidden="true" />
            保存
          </button>
        </span>
      </div>
      <p className="small muted">
        {audience === 'client'
          ? '客先との合意がある決定だけを入れた版です。社内だけのやり取り・AI の注記は入りません。'
          : '確定した結論と決定から組んだ要件定義書です。決定はスレッドの発言から AI が読み取り、あなたが確定したものです。'}
      </p>
      <article className="doc" aria-label="要件定義書">
        <h3 className="doc-title">
          {doc.title} 要件定義書（{audience === 'client' ? '客先提出版' : '社内向け'}）
        </h3>
        <section aria-labelledby="doc-1">
          <h4 id="doc-1">1. 概要</h4>
          {doc.overview ? (
            <AiText view={view} text={doc.overview} />
          ) : (
            <p className="muted">まだ概要がありません（AI が書きます）。</p>
          )}
        </section>
        <section aria-labelledby="doc-2">
          <h4 id="doc-2">2. 関係者</h4>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>名前</th>
                  <th>所属</th>
                  <th>役割</th>
                  <th>決裁者</th>
                </tr>
              </thead>
              <tbody>
                {doc.people.map((p) => (
                  <tr key={`${p.name}|${p.org}`}>
                    <td>{p.name}</td>
                    <td>{p.org}</td>
                    <td>{p.role}</td>
                    <td>{p.decider ? '決裁者' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section aria-labelledby="doc-3">
          <h4 id="doc-3">3. 要件</h4>
          {doc.chapters.length === 0 ? <p className="muted">まだ確定した要件はありません。</p> : null}
          {doc.chapters.map((c) => (
            <section key={c.name} className="doc-chapter" aria-label={c.name}>
              <h5>{c.name}</h5>
              {c.issues.map((i) => (
                <div key={i.issue} className="doc-issue">
                  <IssueLink view={view} id={i.issue} title={i.title} />
                  {i.conclusion ? (
                    <AiText view={view} text={i.conclusion} />
                  ) : (
                    <p className="small muted">結論はまだ確定していません。</p>
                  )}
                  {i.requirements.length > 0 ? requirements(i.requirements) : null}
                </div>
              ))}
            </section>
          ))}
        </section>
        <section aria-labelledby="doc-4">
          <h4 id="doc-4">4. 次期・対象外</h4>
          {doc.later.length > 0 ? requirements(doc.later) : <p className="muted">ありません。</p>}
        </section>
        <section aria-labelledby="doc-5">
          <h4 id="doc-5">5. 未決事項</h4>
          {doc.open.length === 0 ? <p className="muted">ありません。</p> : null}
          <ul className="plain-list">
            {doc.open.map((o) => (
              <li key={o.issue} className="doc-open">
                <IssueLink view={view} id={o.issue} title={o.title} />
                <span className="small muted">{OPEN_LABELS[o.state]}</span>
                {o.waiting.length > 0 ? (
                  <ul className="change-list">
                    {o.waiting.map((w) => (
                      <li key={w.thread}>
                        <button
                          type="button"
                          className="jump"
                          title={w.thread}
                          onClick={() => {
                            const t = view.threads.find((x) => x.id === w.thread);
                            if (t) store.getState().openThread(t.id);
                          }}
                        >
                          {w.source}
                        </button>
                        <span className="small">
                          {w.with.length > 0 ? `（${w.with.join('・')}）` : ''}返事待ち
                          {w.since ? `・${formatSaid(w.since, now)} から` : ''}：{w.asked}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="doc-6">
          <h4 id="doc-6">6. 変更の記録</h4>
          {doc.changes.length === 0 ? (
            <p className="muted">ありません。</p>
          ) : (
            <ul className="change-list">
              {doc.changes.map((c) => (
                <li key={`${c.from.decision}>${c.to.decision}`}>
                  <span className="num">{c.from.label}</span>「{c.from.text}」→{' '}
                  <span className="num">{c.to.label}</span>「{c.to.text}」
                </li>
              ))}
            </ul>
          )}
        </section>
      </article>
    </>
  );
}

function IssueLink({ view, id, title }: { readonly view: View; readonly id: string; readonly title: string }) {
  const store = useRontenStore();
  return (
    <button
      type="button"
      className="jump doc-issue-title"
      title={id}
      onClick={() => {
        const issue = issueOf(view, id);
        if (issue) store.getState().openIssue(issue.id);
      }}
    >
      {title}
    </button>
  );
}

/** 要件の表：番号｜要件｜区分｜合意｜確定日｜出どころ。要件を押すと、その決定のスレッド（無ければ論点）へ */
function RequirementTable({ view, rows }: { readonly view: View; readonly rows: readonly ReportRequirement[] }) {
  const store = useRontenStore();
  const open = (id: string) => {
    const d = decisionOf(view, id);
    if (!d) return;
    const thread = view.threads.find((t) => t.id === d.thread);
    if (thread) store.getState().openThread(thread.id);
    else store.getState().openIssue(d.issue);
  };
  return (
    <div className="table-wrap">
      <table className="table req-table">
        <thead>
          <tr>
            <th>番号</th>
            <th>要件</th>
            <th>区分</th>
            <th>合意</th>
            <th>確定日</th>
            <th>出どころ</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.decision} title={r.decision}>
              <td className="num">{r.label}</td>
              <td>
                <button type="button" className="jump" onClick={() => open(r.decision)}>
                  {r.text}
                </button>
              </td>
              <td>{r.kind}</td>
              <td className="small">{r.agreed.join('・')}</td>
              <td className="num">{r.at ?? ''}</td>
              <td className="small">{r.source ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
