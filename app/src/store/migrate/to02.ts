// 版 9 → 10（0.1 → 0.2 の作り直し。人・スレッド・メッセージ・決定の形にする）。
import {
  type DecisionKind,
  idNumber,
  issueId,
  LINK_TYPES,
  type LinkType,
  messageId,
  type PersonSide,
  personId,
  threadId,
} from '../../shared';
import { isObject, type JsonObject, objectsIn } from './json';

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
export function upgradeFrom9(s: JsonObject, now: string): JsonObject {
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
