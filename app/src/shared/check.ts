// 整合の検査（純粋）：`check`（store がファイルの口を渡す）と、ホストの MCP の `ronten_check`（写し。資料のファイル・往復の記録は無い）。
import { ID_KINDS, type IdKind, idNumber } from './ids';
import type { State } from './model';
import type { MaterialReader } from './ops/context';
import { fail, ok, type Result } from './result';
import type { ConversationBasis } from './view';

/** 検査が外から読むもの。fileExists・rounds が無い（ホストの写し）ときは、その検査を省く */
export interface CheckSources {
  /** root からの相対パスの資料のファイルがあるか */
  readonly fileExists?: (rel: string) => boolean;
  /** 資料（A-…）の本文のファイル */
  readonly materials: MaterialReader;
  /** 往復の記録の番号（読めなければ、その誤り） */
  readonly rounds?: Result<readonly number[], string>;
  /** ホストの写し：資料のもとにしたもののうち、写しに入れなかった AI との会話の数（あれば、もとにしたものは空でない） */
  readonly conversationBasis?: ConversationBasis;
}

/**
 * 整合の検査。エラー：参照の実在（スレッドの論点と相手・メッセージのスレッドと論点と発言者と問い・決定の論点とスレッドと
 * メッセージと合意と置き換え・結論の決定と合意・関連の相手（開いた論点どうし。自分自身でない）・メッセージの資料・資料の論点ともとにしたものと添付先）・
 * ID と採番・要件の番号の重複・根拠の資料の実在・往復の記録の番号。
 * 注意：あなた（立場 me）が 1 人でない・決定とスレッドの論点が違う・資料の今の版に無い根拠・抜けた往復の記録・
 * 資料（A-…）の元のファイルが無い・本文のファイルが無い・本文がファイルで直された
 */
export function checkState(
  state: State,
  sources: CheckSources,
): Result<{ readonly warnings: readonly string[] }, string> {
  const errors: string[] = [];
  const warnings: string[] = [];
  // 採番：キーと id が同じ・番号が採番を超えない（番号の再利用を防ぐ）。種類は ids.ts の表
  const tables: readonly (readonly [IdKind, Readonly<Record<string, { readonly id: string }>>])[] = [
    ['person', state.people],
    ['issue', state.issues],
    ['thread', state.threads],
    ['message', state.messages],
    ['decision', state.decisions],
    ['material', state.materials],
  ];
  for (const [kind, table] of tables) {
    const seq = state.seq[kind];
    for (const [key, v] of Object.entries(table)) {
      if (key !== v.id) errors.push(`${ID_KINDS[kind].label} のキー ${key} と id ${v.id} が違います`);
      if (idNumber(v.id) > seq) errors.push(`${v.id} の番号が採番（seq ${seq}）より大きい（再利用のおそれ）`);
    }
  }
  const people = (owner: string, what: string, ids: readonly string[]): void => {
    for (const id of ids) if (!state.people[id]) errors.push(`${owner} の${what} ${id} が名簿にありません`);
  };
  /** 開いた論点（閉じた論点に残っているのはまとめ損ね。決定・資料は削除した論点に残ってよい：論点と一緒にゴミ箱） */
  const liveIssue = (owner: string, id: string): void => {
    const issue = state.issues[id];
    if (!issue) errors.push(`${owner} の論点 ${id} がありません`);
    else if (issue.status === 'closed') errors.push(`${owner} が閉じた論点 ${id} に残っています`);
  };
  const me = Object.values(state.people).filter((p) => p.side === 'me');
  if (me.length !== 1) warnings.push(`あなた（立場 me）の人が ${me.length} 人です（1 人にしてください）`);
  for (const issue of Object.values(state.issues)) {
    if (issue.mergedInto !== null && !state.issues[issue.mergedInto])
      errors.push(`${issue.id} のまとめ先 ${issue.mergedInto} がありません`);
    for (const id of issue.deleted?.threads ?? [])
      if (!state.threads[id]) errors.push(`${issue.id} の削除で未分類に戻したスレッド ${id} がありません`);
    const c = issue.conclusion;
    if (c) {
      for (const id of c.decisions) {
        const d = state.decisions[id];
        if (!d) errors.push(`${issue.id} の結論のもとにした決定 ${id} がありません`);
        else if (d.issue !== issue.id)
          errors.push(`${issue.id} の結論のもとにした決定 ${id} は論点 ${d.issue} のものです`);
      }
      people(issue.id, '結論の合意', c.agreed);
    }
    for (const l of issue.links) {
      const to = state.issues[l.to];
      if (!to) errors.push(`${issue.id} の関連の相手 ${l.to} がありません`);
      else if (to.id === issue.id) errors.push(`${issue.id} に自分自身への関連があります`);
      else if (issue.status === 'closed' || to.status === 'closed')
        errors.push(`${issue.id} から ${l.to} への関連が閉じた論点に残っています`);
    }
  }
  for (const t of Object.values(state.threads)) {
    if (t.issue !== null) {
      liveIssue(t.id, t.issue);
      // 論点の削除は中のスレッドを未分類へ戻す
      if (state.issues[t.issue]?.deleted) errors.push(`${t.id} が削除した論点 ${t.issue} に残っています`);
    }
    people(t.id, '相手', t.with);
  }
  const exists = new Map<string, boolean>();
  /** ファイルがあるか（分からなければ undefined） */
  const fileExists = (rel: string): boolean | undefined => {
    if (sources.fileExists === undefined) return undefined;
    let v = exists.get(rel);
    if (v === undefined) {
      v = sources.fileExists(rel);
      exists.set(rel, v);
    }
    return v;
  };
  for (const m of Object.values(state.messages)) {
    if (m.thread !== null) {
      const t = state.threads[m.thread];
      if (!t) errors.push(`${m.id} のスレッド ${m.thread} がありません`);
    } else if (m.issue !== null && !state.issues[m.issue]) errors.push(`${m.id} の論点 ${m.issue} がありません`);
    if (m.by !== null) people(m.id, '発言者', [m.by]);
    if (m.material !== null && !state.materials[m.material]) errors.push(`${m.id} の資料 ${m.material} がありません`);
    if (m.replyTo !== null) {
      const ask = state.messages[m.replyTo];
      if (!ask) errors.push(`${m.id} が答えた問い ${m.replyTo} がありません`);
      else if (ask.kind !== 'ask') errors.push(`${m.id} が答えた ${m.replyTo} は問いではありません`);
    }
    if (m.about !== null) {
      const about = state.messages[m.about];
      if (!about) errors.push(`${m.id} が聞いた発言 ${m.about} がありません`);
      else if (about.kind !== 'said') errors.push(`${m.id} が聞いた ${m.about} は発言ではありません`);
      else if (about.thread !== m.thread) errors.push(`${m.id} が聞いた発言 ${m.about} は別のスレッドのものです`);
    }
    if (m.draft !== null) {
      const draft = state.messages[m.draft];
      if (!draft) errors.push(`${m.id} のもとの下書き ${m.draft} がありません`);
      else if (draft.kind !== 'draft') errors.push(`${m.id} のもとの ${m.draft} は下書きではありません`);
      else if (draft.thread !== m.thread) errors.push(`${m.id} のもとの下書き ${m.draft} は別のスレッドのものです`);
    }
    const e = m.evidence;
    if (e) {
      if (fileExists(e.path) === false) errors.push(`${m.id} の根拠の資料 ${e.path} がありません`);
      else if (e.outdated) warnings.push(`${m.id} の原文が資料 ${e.path} の今の版にありません`);
    }
  }
  const numbers = new Map<number, string>();
  for (const d of Object.values(state.decisions)) {
    liveIssue(d.id, d.issue);
    if (d.thread !== null) {
      const t = state.threads[d.thread];
      if (!t) errors.push(`${d.id} のスレッド ${d.thread} がありません`);
      // スレッドを移したあとに、元の論点に残る決定もありうる。気づけるように注意だけ
      else if (t.issue !== d.issue) warnings.push(`${d.id} の論点 ${d.issue} がスレッド ${t.id} の論点と違います`);
    }
    if (d.message !== null) {
      const m = state.messages[d.message];
      if (!m) errors.push(`${d.id} の根拠の発言 ${d.message} がありません`);
      else if (m.thread !== d.thread) errors.push(`${d.id} の根拠の発言 ${d.message} は別のスレッドのものです`);
    }
    people(d.id, '合意', d.agreed);
    for (const id of d.replaces)
      if (id === d.id || !state.decisions[id]) errors.push(`${d.id} が置き換える決定 ${id} がありません`);
    if (d.number !== null) {
      const other = numbers.get(d.number);
      if (other !== undefined) errors.push(`${d.id} と ${other} の要件の番号（${d.number}）が同じです`);
      numbers.set(d.number, d.id);
      if (d.number > state.seq.requirement)
        errors.push(`${d.id} の要件の番号 ${d.number} が採番（seq ${state.seq.requirement}）より大きい`);
    }
  }
  for (const m of Object.values(state.materials)) {
    for (const id of m.issues) liveIssue(m.id, id);
    for (const id of m.basis.messages)
      if (!state.messages[id]) errors.push(`${m.id} のもとにした発言 ${id} がありません`);
    for (const id of m.basis.decisions)
      if (!state.decisions[id]) errors.push(`${m.id} のもとにした決定 ${id} がありません`);
    for (const id of m.basis.materials)
      if (id === m.id || !state.materials[id]) errors.push(`${m.id} のもとにした資料 ${id} がありません`);
    if (
      m.kind === 'summary' &&
      m.basis.messages.length + m.basis.decisions.length + m.basis.materials.length === 0 &&
      !sources.conversationBasis?.[m.id]
    )
      warnings.push(`${m.id} は AI がまとめた資料ですが、もとにしたものがありません`);
    for (const id of m.attached) {
      const msg = state.messages[id];
      if (!msg) errors.push(`${m.id} の添付先のメッセージ ${id} がありません`);
      else if (msg.kind !== 'said') errors.push(`${m.id} の添付先 ${id} は発言ではありません`);
    }
    if (m.from.path !== null && fileExists(m.from.path) === false)
      warnings.push(`${m.id} の元の資料 ${m.from.path} がありません`);
    const body = sources.materials(m.id);
    if (body === null) warnings.push(`${m.id} の本文のファイル .ronten/materials/${m.id}.md がありません`);
    else if (body.hash !== m.hash)
      warnings.push(`${m.id} の本文がファイルで直されています（AI は読んで read_material）`);
  }
  const rounds = sources.rounds;
  if (rounds !== undefined && !rounds.ok) errors.push(...rounds.errors);
  else if (rounds !== undefined) {
    const ns = new Set(rounds.value);
    for (const n of ns)
      if (n > state.seq.round) errors.push(`往復の記録 ${n} が採番（seq ${state.seq.round}）より大きい`);
    for (let n = 1; n <= state.seq.round; n++) if (!ns.has(n)) warnings.push(`往復の記録 ${n} がありません`);
  }
  return errors.length ? fail(...errors) : ok({ warnings });
}
