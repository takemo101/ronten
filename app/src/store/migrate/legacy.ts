// 版 2〜9（0.1）の移行：0.1 の形の中で、欄を足して埋める。
import { fill, isObject, type JsonObject, objectsIn } from './json';

/** 版 2 → 3：版 2 の間に足し、読むときに既定値で埋めていた欄を、書いて持つ形にする（JSON.parse したての値を直す） */
export function upgradeFrom2(s: JsonObject): JsonObject {
  const evidenceIn = (list: unknown): void => {
    for (const e of objectsIn(list)) fill(e, { outdated: false });
  };
  if (isObject(s.seq)) fill(s.seq, { letter: 0 });
  fill(s, { letters: {} });
  for (const item of objectsIn(s.items)) {
    fill(item, { background: '', letter: null });
    evidenceIn(item.evidence);
  }
  for (const answer of objectsIn(s.answers)) if (isObject(answer.evidence)) evidenceIn([answer.evidence]);
  for (const intake of objectsIn(s.intakes)) fill(intake, { letter: null });
  for (const issue of objectsIn(s.issues)) {
    fill(issue, { wantConclusion: null });
    // 時刻を持たないわかっていることは、論点を作ったときに置く（やり取りの時間順）
    for (const d of objectsIn(issue.decided)) {
      if (d.at === undefined || d.at === '') d.at = issue.created;
      evidenceIn(d.evidence);
    }
    if (isObject(issue.conclusion)) evidenceIn(issue.conclusion.evidence);
  }
  for (const rule of objectsIn(s.rules)) fill(rule, { why: '' });
  for (const message of objectsIn(s.messages)) fill(message, { issue: null, item: null });
  // 受信箱の変更の文は、parse したあとに作る（upgradeState）
  for (const entry of objectsIn(s.inbox)) fill(entry, { change: '' });
  s.version = 3;
  return s;
}

/**
 * 版 3 → 4：メモの問い（`kind: 'ask'`）は依頼（Q-…）に、その答え（`kind: 'answer'`）は依頼の答えに移し、
 * 覚え書き（`note`）だけをメモに残す。質問に「削除した」（`hidden`）を足す
 */
export function upgradeFrom3(s: JsonObject): JsonObject {
  if (isObject(s.seq)) fill(s.seq, { request: 0 });
  const requests: JsonObject = {};
  for (const item of objectsIn(s.items)) fill(item, { hidden: false });
  const asks: { issue: unknown; memo: JsonObject; answer: JsonObject | undefined }[] = [];
  for (const issue of objectsIn(s.issues)) {
    const memos = objectsIn(issue.memos);
    for (const memo of memos)
      if (memo.kind === 'ask')
        asks.push({ issue: issue.id, memo, answer: memos.find((m) => m.kind === 'answer' && m.replyTo === memo.id) });
    issue.memos = memos.filter((m) => m.kind === 'note').map((m) => ({ id: m.id, at: m.at, text: m.text }));
  }
  // 番号は問いを書いた順
  asks.sort(
    (a, b) => String(a.memo.at).localeCompare(String(b.memo.at)) || String(a.memo.id).localeCompare(String(b.memo.id)),
  );
  let n = 0;
  for (const { issue, memo, answer } of asks) {
    n += 1;
    // 0.1 の依頼の ID の形（Q-0001）。版 10 への移行で、スレッドの外の問いになる
    const id = `Q-${String(n).padStart(4, '0')}`;
    requests[id] = {
      id,
      issue,
      item: null,
      text: memo.text,
      at: memo.at,
      answer: answer ? { text: answer.text, at: answer.at, changed: [] } : null,
    };
  }
  if (isObject(s.seq)) s.seq.request = n;
  s.requests = requests;
  // 版 2 からの受信箱のメモの問いは、もうメモではないので、ここで文を作る（ほかの op の文は parse のあとに作る）
  for (const entry of objectsIn(s.inbox))
    if (entry.change === '' && isObject(entry.op) && entry.op.op === 'memo' && entry.op.ask === true)
      entry.change = `${String(entry.op.issue)}で AI に聞いた：「${String(entry.op.text)}」`;
  s.version = 4;
  return s;
}

/** 版 4 → 5：決まり（facts）を足す。確定済みの論点は「結論を決まりに分ける」（AI の番）になる */
export function upgradeFrom4(s: JsonObject): JsonObject {
  if (isObject(s.seq)) fill(s.seq, { fact: 0 });
  fill(s, { facts: {} });
  s.version = 5;
  return s;
}

/** 版 5 → 6：取り込みに「取り消した」（withdrawn）を足す */
export function upgradeFrom5(s: JsonObject): JsonObject {
  for (const intake of objectsIn(s.intakes)) fill(intake, { withdrawn: null });
  s.version = 6;
  return s;
}

/** 版 6 → 7：論点に食い違い（conflict）を足す（今までの論点は、食い違いの論点ではない） */
export function upgradeFrom6(s: JsonObject): JsonObject {
  for (const issue of objectsIn(s.issues)) fill(issue, { conflict: null });
  s.version = 7;
  return s;
}

/**
 * 版 7 → 8：決まりに移した記録（movedFrom）、確認事項に AI の取り下げ（withdrawn）、論点に AI が取り下げたわかっていること・外した関連
 * （withdrawn）を足す（今までのものは、移していない・取り下げていない）。決まりの取り下げ（withdrawn）は状態の語が増えただけ
 */
export function upgradeFrom7(s: JsonObject): JsonObject {
  for (const fact of objectsIn(s.facts)) fill(fact, { movedFrom: [] });
  for (const item of objectsIn(s.items)) fill(item, { withdrawn: null });
  for (const issue of objectsIn(s.issues)) fill(issue, { withdrawn: { decided: [], links: [] } });
  s.version = 8;
  return s;
}

/**
 * 版 8 → 9：結論に行（facts）を足す（前の版の結論は行を持たない＝null。確定していれば「結論を決まりに分ける」のまま）。
 * 食い違いは論点に付けたものの並び（conflicts）にする：前の版の食い違いの論点（conflict）は、その論点に付いた 1 つの未決の食い違い
 * （note は札の note かひとこと・根拠はわかっていることに残っているので空・付けた時刻は論点を作った時刻）。結論が確定すれば決着する（前の版どおり）。
 * 決まりの状態の語（draft）が増えたのは、移行が要らない
 */
export function upgradeFrom8(s: JsonObject): JsonObject {
  for (const issue of objectsIn(s.issues)) {
    if (isObject(issue.conclusion)) fill(issue.conclusion, { facts: null });
    const old = issue.conflict;
    if (isObject(old)) {
      const flag = objectsIn(issue.flags).find((f) => f.type === 'conflict');
      const note = typeof flag?.note === 'string' && flag.note ? flag.note : issue.gist;
      issue.conflicts = [
        { ...old, note: typeof note === 'string' ? note : '', evidence: [], at: issue.created, resolved: null },
      ];
    } else fill(issue, { conflicts: [] });
    delete issue.conflict;
  }
  s.version = 9;
  return s;
}
