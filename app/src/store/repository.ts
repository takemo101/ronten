// `.ronten/` の読み書き：設定・状態・往復の記録・読み終えた版の本文・サーバーの情報。
import fs from 'node:fs';
import { z } from 'zod';
import {
  type Config,
  configSchema,
  type DecisionKind,
  emptyState,
  fail,
  idNumber,
  invariant,
  issueId,
  LINK_TYPES,
  type LinkType,
  messageId,
  ok,
  type PersonSide,
  pastOpSchema,
  personId,
  type Result,
  type RoundRecord,
  STATE_VERSION,
  type State,
  stateSchema,
  threadId,
} from '../shared';
import { errnoOf, readIfExists, writeFileAtomic } from './files';
import { parseJsonWith, parseWith } from './parse';
import { configFile, portFile, rontenDir, roundFile, roundsDir, serverFile, snapFile, stateFile } from './paths';

export function loadConfig(root: string): Result<Config, string> {
  const raw = readIfExists(configFile(root));
  if (raw === undefined) return fail(`${configFile(root)} がありません。先に init してください`);
  return parseJsonWith(configSchema, raw.toString('utf8'), 'config.json');
}

/** 状態。まだ無ければ空の状態。前の版は upgradeState で今の版にして読む（now は空の状態と移行が使う時刻） */
export function loadState(root: string, now: string): Result<State, string> {
  const raw = readIfExists(stateFile(root));
  if (raw === undefined) return ok(emptyState(now));
  const json = parseJsonWith(z.unknown(), raw.toString('utf8'), 'state.json');
  return json.ok ? upgradeState(json.value, now) : json;
}

// ---------- 状態の版の移行（ここだけに置く。内側は今の版の形だけを扱う。設計原則 7） ----------

type JsonObject = Record<string, unknown>;
const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);
/** 配列の要素・表の値のうち、オブジェクトのもの */
const objectsIn = (v: unknown): JsonObject[] =>
  (Array.isArray(v) ? v : isObject(v) ? Object.values(v) : []).filter(isObject);
/** 無い欄だけを埋める */
function fill(o: JsonObject, values: JsonObject): void {
  for (const [key, value] of Object.entries(values)) if (o[key] === undefined) o[key] = value;
}

/** 版 2 → 3：版 2 の間に足し、読むときに既定値で埋めていた欄を、書いて持つ形にする（JSON.parse したての値を直す） */
function upgradeFrom2(s: JsonObject): JsonObject {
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
function upgradeFrom3(s: JsonObject): JsonObject {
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
function upgradeFrom4(s: JsonObject): JsonObject {
  if (isObject(s.seq)) fill(s.seq, { fact: 0 });
  fill(s, { facts: {} });
  s.version = 5;
  return s;
}

/** 版 5 → 6：取り込みに「取り消した」（withdrawn）を足す */
function upgradeFrom5(s: JsonObject): JsonObject {
  for (const intake of objectsIn(s.intakes)) fill(intake, { withdrawn: null });
  s.version = 6;
  return s;
}

/** 版 6 → 7：論点に食い違い（conflict）を足す（今までの論点は、食い違いの論点ではない） */
function upgradeFrom6(s: JsonObject): JsonObject {
  for (const issue of objectsIn(s.issues)) fill(issue, { conflict: null });
  s.version = 7;
  return s;
}

/**
 * 版 7 → 8：決まりに移した記録（movedFrom）、確認事項に AI の取り下げ（withdrawn）、論点に AI が取り下げたわかっていること・外した関連
 * （withdrawn）を足す（今までのものは、移していない・取り下げていない）。決まりの取り下げ（withdrawn）は状態の語が増えただけ
 */
function upgradeFrom7(s: JsonObject): JsonObject {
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
function upgradeFrom8(s: JsonObject): JsonObject {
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

// ---------- 版 9 → 10（0.1 → 0.2 の作り直し。人・スレッド・メッセージ・決定の形にする） ----------

/** 0.1 の社内の確認先の名前（設定の internalParty の既定）。この名前の人は社内（us） */
const INTERNAL_PARTY_9 = '社内';
/** 0.1 の決まりの区分 → 決定の区分（ほかの区分は今回対応） */
const KIND_FROM_9: Readonly<Record<string, DecisionKind>> = {
  確定: '今回対応',
  今回対応: '今回対応',
  進める前提: '前提',
  次期: '次期',
  拒否: '対象外',
};
/** 0.1 の関連の種類 → 関連の種類（食い違い conflicts は関連 relates に） */
const LINK_FROM_9: Readonly<Record<string, LinkType>> = {
  relates: 'relates',
  conflicts: 'relates',
  supersedes: 'supersedes',
};
/** 0.1 の関連の note は空のことがある（今は必須） */
const LINK_NOTE_9 = '0.1 から引き継いだ関連';
/** 0.1 の根拠のうち、ronten の中の文（`intake:T-0001`・`answer:A-0001`）を指すもの。資料ではないので持ち込まない */
const isVirtualPath9 = (p: string): boolean => /^[a-z]+:/.test(p);
/** 空でない文字。ほかは null */
const textOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const countOf = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0);
const byNumber = (list: JsonObject[]): JsonObject[] =>
  list.sort((a, b) => idNumber(String(a.id)) - idNumber(String(b.id)));
/** スレッドの題にする文の頭 */
const ABOUT_CHARS = 60;

/**
 * 版 9 → 10（0.1 → 0.2）：確認事項・回答・決まり・依頼を、人・スレッド・メッセージ・決定にする。
 * 人は あなた（P-001）と確認先の名前。確認事項 1 つが 1 つのスレッド、送った質問はあなたの発言・回答は確認先の発言になる。
 * 決まりは決定（ID はそのまま。結論の案の行（draft）は、結論が案の論点だけ決定の案に残す）。依頼はスレッドの外の問いと答え。
 * 開いた論点の関連は引き継ぐ（conflicts は relates に。閉じた論点・無い論点・自分自身への関連は捨てる。版 11 の形の欄を先に持つ）。
 * 論点のメモ（`issues[].memos`）は、移した先の論点のメモ（スレッドの外の `kind: 'memo'`・あなたの覚え書き。版 12 の語を先に使う）にする。
 * 文・取り込み・ルール・わかっていること・食い違い・札は捨てる。受信箱は空にする（前の版の人の操作は今の op にできない）
 */
function upgradeFrom9(s: JsonObject, now: string): JsonObject {
  const seq = isObject(s.seq) ? s.seq : {};
  const timeOf = (v: unknown): string => textOf(v) ?? now;

  // 人：あなたと、確認先の名前（同じ文字は 1 人）
  const people: Record<string, JsonObject> = {};
  const personOfName = new Map<string, string>();
  const addPerson = (name: string, side: PersonSide, org: string): string => {
    const id = personId(personOfName.size + 1);
    people[id] = { id, name, org, role: '', side, decider: false, aliases: [], created: now, updated: now };
    personOfName.set(name, id);
    return id;
  };
  const me = addPerson('私', 'me', INTERNAL_PARTY_9);
  const partyPerson = (v: unknown): string | null => {
    const name = textOf(v)?.trim();
    if (name === undefined) return null;
    const internal = name === INTERNAL_PARTY_9;
    return personOfName.get(name) ?? addPerson(name, internal ? 'us' : 'client', internal ? INTERNAL_PARTY_9 : '');
  };
  const items = byNumber(objectsIn(s.items));
  const answers = objectsIn(s.answers).sort(
    (a, b) => String(a.recorded).localeCompare(String(b.recorded)) || idNumber(String(a.id)) - idNumber(String(b.id)),
  );
  const facts = byNumber(objectsIn(s.facts));
  for (const item of items) partyPerson(item.party);
  for (const a of answers) partyPerson(a.from);
  for (const f of facts) partyPerson(f.agreedWith);

  // 論点：保留も開いた論点に。タグの先頭を章に
  const oldIssues = byNumber(objectsIn(s.issues));
  const issues: Record<string, JsonObject> = {};
  for (const i of oldIssues) {
    const closed = i.status === 'closed';
    const id = String(i.id);
    issues[id] = {
      id,
      title: i.title,
      chapter: Array.isArray(i.tags) ? textOf(i.tags[0]) : null,
      status: closed ? 'closed' : 'open',
      mergedInto: closed ? (textOf(i.mergedInto) ?? null) : null,
      conclusion: null,
      links: [],
      created: timeOf(i.created),
      updated: timeOf(i.updated),
    };
  }
  for (const i of oldIssues) {
    const from = issues[String(i.id)];
    if (from?.status !== 'open') continue;
    const links: { to: unknown; type: LinkType; note: string; at: unknown }[] = [];
    for (const l of objectsIn(i.links)) {
      const type = LINK_FROM_9[String(l.type)];
      const to = typeof l.to === 'string' ? issues[l.to] : undefined;
      if (type === undefined || to?.status !== 'open' || to.id === from.id) continue;
      if (links.some((x) => x.to === to.id && x.type === type)) continue;
      links.push({ to: to.id, type, note: textOf(l.note) ?? LINK_NOTE_9, at: from.updated });
    }
    from.links = links.sort(
      (a, b) =>
        idNumber(String(a.to)) - idNumber(String(b.to)) || LINK_TYPES.indexOf(a.type) - LINK_TYPES.indexOf(b.type),
    );
  }
  /** まとめた論点は、まとめ先へたどる（無い論点は null） */
  const liveIssue = (v: unknown): string | null => {
    let cur = typeof v === 'string' ? issues[v] : undefined;
    const seen = new Set<unknown>();
    while (cur?.status === 'closed' && typeof cur.mergedInto === 'string' && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = issues[cur.mergedInto];
    }
    return cur ? String(cur.id) : null;
  };
  let issueSeq = countOf(seq.issue);
  let otherIssue: string | null = null;
  /** 論点の無い決まりを入れる論点（要るときに 1 つだけ作る） */
  const otherIssueId = (): string => {
    if (otherIssue === null) {
      issueSeq += 1;
      otherIssue = issueId(issueSeq);
      issues[otherIssue] = {
        id: otherIssue,
        title: 'その他の決まり（0.1 から）',
        chapter: null,
        status: 'open',
        mergedInto: null,
        conclusion: null,
        links: [],
        created: now,
        updated: now,
      };
    }
    return otherIssue;
  };
  const oldConclusion = (v: unknown): JsonObject | undefined => {
    const c = oldIssues.find((i) => i.id === v)?.conclusion;
    return isObject(c) ? c : undefined;
  };

  // 決定：決まり（ID はそのまま）。有効な決定には確定した順に要件の番号
  const decisions: Record<string, JsonObject> = {};
  for (const f of facts) {
    const status = f.status === 'draft' ? (oldConclusion(f.issue)?.state === 'proposed' ? 'proposed' : null) : f.status;
    if (typeof status !== 'string') continue;
    const id = String(f.id);
    decisions[id] = {
      id,
      issue: liveIssue(f.issue) ?? otherIssueId(),
      thread: null,
      message: null,
      quote: null,
      text: f.text,
      kind: KIND_FROM_9[String(f.kind)] ?? '今回対応',
      agreed: [partyPerson(f.agreedWith) ?? me],
      status,
      number: null,
      replaces: [],
      by: f.by === 'human' ? 'human' : 'ai',
      reason: textOf(f.reason),
      created: timeOf(f.created),
      updated: timeOf(f.updated),
      decidedAt: textOf(f.decidedAt),
    };
  }
  for (const f of facts) {
    const d = decisions[String(f.id)];
    if (d && Array.isArray(f.supersedes))
      d.replaces = f.supersedes.filter((id): id is string => typeof id === 'string' && id !== d.id && !!decisions[id]);
  }
  const active = Object.values(decisions)
    .filter((d) => d.status === 'active')
    .sort(
      (a, b) =>
        String(a.decidedAt ?? a.updated).localeCompare(String(b.decidedAt ?? b.updated)) ||
        idNumber(String(a.id)) - idNumber(String(b.id)),
    );
  active.forEach((d, i) => {
    d.number = i + 1;
  });

  // 結論：文・状態・確定の時刻を移す。合意と、もとにした決定は、その論点の有効な決定から
  for (const old of oldIssues) {
    const c = old.conclusion;
    const issue = issues[String(old.id)];
    if (!isObject(c) || textOf(c.text) === null || !issue) continue;
    const base = byNumber(Object.values(decisions).filter((d) => d.issue === issue.id && d.status === 'active'));
    issue.conclusion = {
      text: c.text,
      agreed: [...new Set(base.flatMap((d) => (Array.isArray(d.agreed) ? d.agreed : [])))],
      decisions: base.map((d) => d.id),
      state: c.state,
      by: c.by === 'human' ? 'human' : 'ai',
      at: timeOf(c.at ?? old.updated),
      decidedAt: textOf(c.decidedAt),
      reason: textOf(c.reason),
    };
  }

  // スレッドとメッセージ：隠していない確認事項 1 つに 1 つのスレッド
  const threads: Record<string, JsonObject> = {};
  const messages: Record<string, JsonObject> = {};
  let messageSeq = 0;
  const addMessage = (m: JsonObject & { kind: string; text: unknown; created: string }): string => {
    messageSeq += 1;
    const id = messageId(messageSeq);
    messages[id] = {
      id,
      thread: null,
      issue: null,
      by: null,
      name: null,
      at: null,
      key: null,
      url: null,
      evidence: null,
      replyTo: null,
      author: 'ai',
      hidden: false,
      reason: null,
      ...m,
    };
    return id;
  };
  let threadSeq = 0;
  for (const item of items) {
    if (item.hidden === true || (item.withdrawn ?? null) !== null) continue;
    threadSeq += 1;
    const thread = threadId(threadSeq);
    const party = partyPerson(item.party);
    const issue = liveIssue(item.issue);
    const body = String(item.text);
    threads[thread] = {
      id: thread,
      key: `ronten:${String(item.id)}`,
      issue,
      channel: 'other',
      label: String(item.id),
      about: Array.from(body.trim()).slice(0, ABOUT_CHARS).join(''),
      with: party === null ? [] : [party],
      url: null,
      path: null,
      settled: item.status === 'resolved' || item.status === 'dropped',
      reviewedAt: now,
      created: timeOf(item.created),
      updated: timeOf(item.updated),
    };
    const draft = isObject(item.draft) ? textOf(item.draft.text) : null;
    const asked = textOf(item.askedAt);
    if (asked !== null)
      addMessage({ thread, issue, kind: 'said', by: me, at: asked, text: draft ?? body, created: asked });
    else if (draft !== null) addMessage({ thread, issue, kind: 'draft', text: draft, created: timeOf(item.updated) });
    for (const a of answers) {
      if (a.item !== item.id) continue;
      const by = partyPerson(a.from) ?? party;
      const e = a.evidence;
      addMessage({
        thread,
        issue,
        kind: 'said',
        by,
        name: by === null ? '相手' : null,
        at: textOf(a.at),
        text: a.text,
        key: String(a.id),
        evidence:
          isObject(e) && typeof e.path === 'string' && !isVirtualPath9(e.path)
            ? {
                path: e.path,
                lines: e.lines ?? null,
                quote: e.quote,
                hash: e.hash,
                verified: e.verified,
                outdated: e.outdated,
              }
            : null,
        created: timeOf(a.recorded),
      });
    }
  }
  // 依頼 → スレッドの外の問い（答えは note の replyTo）。ベルのメッセージ → スレッドの外の note
  for (const r of byNumber(objectsIn(s.requests))) {
    const issue = liveIssue(r.issue);
    const ask = addMessage({
      issue,
      kind: 'ask',
      by: me,
      at: textOf(r.at),
      text: r.text,
      author: 'human',
      created: timeOf(r.at),
    });
    const answer = r.answer;
    if (isObject(answer) && textOf(answer.text) !== null)
      addMessage({
        issue,
        kind: 'note',
        at: textOf(answer.at),
        text: answer.text,
        replyTo: ask,
        created: timeOf(answer.at),
      });
  }
  for (const m of objectsIn(s.messages))
    if (textOf(m.text) !== null)
      addMessage({ issue: liveIssue(m.issue), kind: 'note', at: textOf(m.at), text: m.text, created: timeOf(m.at) });
  // 論点のメモ → 移した先の論点のメモ（書いた順）
  const memos = oldIssues.flatMap((i) => objectsIn(i.memos).map((memo) => ({ issue: liveIssue(i.id), memo })));
  memos.sort((a, b) => String(a.memo.at).localeCompare(String(b.memo.at)));
  for (const { issue, memo } of memos)
    if (textOf(memo.text) !== null)
      addMessage({
        issue,
        kind: 'memo',
        by: me,
        at: textOf(memo.at),
        text: memo.text,
        author: 'human',
        created: timeOf(memo.at),
      });

  const story = s.story;
  const cursor = isObject(s.cursor) ? s.cursor : {};
  return {
    version: 10,
    seq: {
      person: personOfName.size,
      issue: issueSeq,
      thread: threadSeq,
      message: messageSeq,
      // 決定は決まりの ID を引き継ぐので、決まりの採番も引き継ぐ（捨てた決まりの番号も再利用しない）
      decision: Math.max(countOf(seq.fact), ...Object.keys(decisions).map(idNumber)),
      requirement: active.length,
      round: countOf(seq.round),
    },
    overview: null,
    brief:
      isObject(story) && textOf(story.text) !== null
        ? { text: story.text, at: timeOf(story.at), round: countOf(story.round) }
        : null,
    sources: isObject(s.sources) ? s.sources : {},
    people,
    issues,
    threads,
    messages,
    decisions,
    inbox: [],
    cursor: { aiSeenRound: countOf(cursor.aiSeenRound) },
  };
}

/** 版 10 → 11：論点に関連（links）を足す（0.2.0 の論点は関連を持たない。版 9 からの移行は先に持つ） */
function upgradeFrom10(s: JsonObject): JsonObject {
  for (const issue of objectsIn(s.issues)) fill(issue, { links: [] });
  s.version = 11;
  return s;
}

/** 版 11 → 12：メッセージの種類に人のメモ（`memo`）を足した。形は変えない */
function upgradeFrom11(s: JsonObject): JsonObject {
  s.version = 12;
  return s;
}

/** 版 12 → 13：資料（Markdown にした写し）を足す。採番・一覧は空、メッセージは資料についてのものではない */
function upgradeFrom12(s: JsonObject): JsonObject {
  if (isObject(s.seq)) fill(s.seq, { material: 0 });
  fill(s, { materials: {} });
  for (const m of objectsIn(s.messages)) fill(m, { material: null });
  s.version = 13;
  return s;
}

/** 版 13 → 14：資料に種類（kind）・もとにしたもの（basis）・添付されたメッセージ（attached）を足す。前の資料はすべて写し */
function upgradeFrom13(s: JsonObject): JsonObject {
  // 資料ごとに新しい値で埋める（同じ配列を共有しない）
  for (const m of objectsIn(s.materials))
    fill(m, { kind: 'copy', basis: { messages: [], decisions: [], materials: [] }, attached: [] });
  s.version = 14;
  return s;
}

/** 版 n → n+1 の移行（キーは前の版）。版を上げたら、ここに足す。now は移行の時刻 */
const UPGRADES: Readonly<Record<number, (s: JsonObject, now: string) => JsonObject>> = {
  2: upgradeFrom2,
  3: upgradeFrom3,
  4: upgradeFrom4,
  5: upgradeFrom5,
  6: upgradeFrom6,
  7: upgradeFrom7,
  8: upgradeFrom8,
  9: upgradeFrom9,
  10: upgradeFrom10,
  11: upgradeFrom11,
  12: upgradeFrom12,
  13: upgradeFrom13,
};

/**
 * 読んだ状態（JSON）を今の版（STATE_VERSION）の形にして parse する。前の版は 1 版ずつ上げる。
 * 版 1 は移行を作らず、作り直しを促す（判断 14）。now は移行の時刻（版 9 → 10 の人・スレッドの読んだ時刻）。
 * 往復の記録（rounds/）の op は、その時の版の op の形のまま残るので、形を問わずに読む（`pastOpSchema`）
 */
export function upgradeState(raw: unknown, now: string): Result<State, string> {
  const given = isObject(raw) ? raw.version : undefined;
  if (!isObject(raw) || typeof given !== 'number' || (given !== STATE_VERSION && UPGRADES[given] === undefined))
    return fail(
      `state.json の形が古い（version ${String(given)}）。ronten ${STATE_VERSION} の形ではありません。.ronten/state.json と .ronten/rounds/ を消して作り直してください`,
    );
  let json = raw;
  for (let v = given; v < STATE_VERSION; v++) {
    const upgrade = UPGRADES[v];
    invariant(upgrade, `版 ${v} からの移行がありません`);
    json = upgrade(json, now);
  }
  return parseWith(stateSchema, json, 'state.json');
}

export function saveState(root: string, state: State): void {
  writeFileAtomic(stateFile(root), `${JSON.stringify(state, null, 2)}\n`);
}

const GITIGNORE = 'server.json\nlock\nsnap/\nport\nai-waiting\n';

/** `.ronten/` と、その `.gitignore` を用意する */
export function ensureRontenDir(root: string): void {
  fs.mkdirSync(rontenDir(root), { recursive: true });
  const file = `${rontenDir(root)}/.gitignore`;
  if (!fs.existsSync(file)) fs.writeFileSync(file, GITIGNORE);
}

// ---------- 往復の記録 ----------

const roundSchema = z.object({
  n: z.number().int().min(1),
  by: z.enum(['ai', 'human']),
  at: z.string(),
  ops: z.array(pastOpSchema),
  message: z.string().nullable(),
  changes: z.array(z.string()),
});

export const roundExists = (root: string, n: number): boolean => fs.existsSync(roundFile(root, n));

/** 往復を書く。同じ番号の記録が既にあればエラー（追記だけ） */
export function writeRound(root: string, round: RoundRecord): Result<number, string> {
  const file = roundFile(root, round.n);
  fs.mkdirSync(roundsDir(root), { recursive: true });
  try {
    fs.writeFileSync(file, `${JSON.stringify(round, null, 2)}\n`, { flag: 'wx' });
  } catch (e) {
    if (errnoOf(e) === 'EEXIST') return fail(`往復の記録 ${file} が既にあります（状態と記録の番号が食い違っています）`);
    throw e;
  }
  return ok(round.n);
}

/** `after` より後ろの往復を、番号の順に */
export function readRounds(root: string, after: number): Result<RoundRecord[], string> {
  let names: string[];
  try {
    names = fs.readdirSync(roundsDir(root));
  } catch (e) {
    if (errnoOf(e) === 'ENOENT') return ok([]);
    throw e;
  }
  const rounds: RoundRecord[] = [];
  const errors: string[] = [];
  for (const name of names.filter((n) => /^\d{6}\.json$/.test(n)).sort()) {
    if (Number(name.slice(0, 6)) <= after) continue;
    const r = parseJsonWith(roundSchema, fs.readFileSync(`${roundsDir(root)}/${name}`, 'utf8'), `rounds/${name}`);
    if (r.ok) rounds.push(r.value);
    else errors.push(...r.errors);
  }
  return errors.length ? fail(...errors) : ok(rounds);
}

// ---------- 読み終えた版の本文 ----------

export function saveSnap(root: string, hash: string, lines: readonly string[]): void {
  const file = snapFile(root, hash);
  if (!fs.existsSync(file)) writeFileAtomic(file, lines.join('\n'));
}

export function readSnap(root: string, hash: string): string[] | undefined {
  const raw = readIfExists(snapFile(root, hash));
  return raw === undefined ? undefined : raw.toString('utf8').split('\n');
}

// ---------- サーバーの情報（合言葉を含むので 0600） ----------

const serverInfoSchema = z.object({
  pid: z.number().int(),
  port: z.number().int(),
  token: z.string(),
  startedAt: z.string(),
});
export type ServerInfo = z.infer<typeof serverInfoSchema>;

export function writeServerInfo(root: string, info: ServerInfo): void {
  writeFileAtomic(serverFile(root), `${JSON.stringify(info)}\n`, 0o600);
}

/** 無い・壊れている → undefined（動いているサーバーは無い扱い。起こし直せば書き直される） */
export function readServerInfo(root: string): ServerInfo | undefined {
  const raw = readIfExists(serverFile(root));
  if (raw === undefined) return undefined;
  const r = parseJsonWith(serverInfoSchema, raw.toString('utf8'), 'server.json');
  return r.ok ? r.value : undefined;
}

export function removeServerInfo(root: string): void {
  fs.rmSync(serverFile(root), { force: true });
}

/** 前回のポート。無い・壊れている → undefined（空いているポートで起こす） */
export function readLastPort(root: string): number | undefined {
  const n = Number(readIfExists(portFile(root))?.toString('utf8').trim());
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : undefined;
}

export function writeLastPort(root: string, port: number): void {
  writeFileAtomic(portFile(root), `${port}\n`);
}
