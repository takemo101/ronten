// 画面に見せる、エージェントがしたことの記録（1 回の頼みぶん。起きた順）：考え・文・道具。状態には保存しない。
// ronten の道具は、サーバーが実際に受けた呼び出し（tools.ts の watch）から中身を書く。エージェントの知らせ（ACP）は、
// 種類で形が違い、中身が欠けることもあるので、始まりと終わりだけに使う。ほかの道具は、知らせの題・入力・結果をそのまま見せる。
import os from 'node:os';
import type { AgentActivity } from '../../shared';
import type { Result } from '../../shared/result';
import { commandOf, rontenStep, rontenToolOf, stepText, type ToolCall, visible } from './permission';

/** ronten の道具がすること：1 行の言い方と、書く中身（op ごとの 1 行） */
export interface ToolSaid {
  readonly title: string;
  readonly lines: readonly string[];
}
type ToolEntry = Extract<AgentActivity, { kind: 'tool' }>;

const ENTRY_KEEP = 80;
/** 1 つの欄の長さ（画面は作業中、1 秒に 1〜2 回読み直す） */
const FIELD_KEEP = 2000;
const TEXT_KEEP = 20_000;

const clip = (text: string): string => {
  const shown = visible(text.trim());
  return shown.length > FIELD_KEEP ? `${shown.slice(0, FIELD_KEEP)}\n…（あと ${shown.length - FIELD_KEEP} 字）` : shown;
};
/** 題の中のホームの場所を ~ に（`../../../Users/…` と書くものもある） */
const tidy = (title: string): string =>
  title.replace(/(?:\.\.\/)+(?=Users\/|home\/)/gu, '/').replaceAll(os.homedir(), '~');
const orNull = (text: string | null): string | null => (text === null || text.trim() === '' ? null : clip(text));

const STATES: Readonly<Record<string, ToolEntry['state']>> = { completed: 'done', failed: 'failed' };

export interface ActivityLog {
  readonly entries: readonly AgentActivity[];
  /** 道具を 1 つでも使ったか */
  readonly worked: boolean;
  /** 最後の道具のあとの文（答えになりうるもの。道具の前の文は「これから調べます」など） */
  readonly lastText: string;
  say(kind: 'text' | 'thought', chunk: string): void;
  /** エージェントの知らせ。ronten の道具かは、許可と同じ見分け方（isRonten）で */
  tool(call: ToolCall, isRonten: boolean): void;
  /** ronten の道具が呼ばれた（said が null は、入力が正しくない）。返り値に結果を渡す */
  ronten(name: string, said: ToolSaid | null): (result: Result<string, string>) => void;
}

export function createActivityLog(): ActivityLog {
  let entries: readonly AgentActivity[] = [];
  let made = 0;
  let madeText = 0;
  /** ACP の番号 → 記録 */
  const byCall = new Map<string, string>();
  const ofRonten = new Set<string>();
  /** まだ中身の無い ronten の道具（知らせだけ来た）と、知らせのまだ無いもの（呼び出しだけ来た） */
  let announced: { readonly id: string; readonly name: string }[] = [];
  const unannounced: { readonly id: string; readonly name: string }[] = [];

  const take = (list: { readonly id: string; readonly name: string }[], name: string): string | undefined => {
    const at = list.findIndex((x) => x.name === name);
    return at < 0 ? undefined : list.splice(at, 1)[0]?.id;
  };
  const add = (entry: Omit<ToolEntry, 'id' | 'kind'>): string => {
    const id = `t${++made}`;
    entries = [...entries, { kind: 'tool' as const, id, ...entry }].slice(-ENTRY_KEEP);
    return id;
  };
  const patch = (id: string, next: Partial<ToolEntry>): void => {
    entries = entries.map((e) => (e.kind === 'tool' && e.id === id ? { ...e, ...next } : e));
  };

  return {
    get entries() {
      return entries;
    },
    get worked() {
      return made > 0;
    },
    get lastText() {
      const last = entries.findLastIndex((e) => e.kind === 'tool');
      return entries
        .slice(last + 1)
        .flatMap((e) => (e.kind === 'text' ? [e.text.trim()] : []))
        .join('\n\n');
    },
    say(kind, chunk) {
      const last = entries.at(-1);
      if (last?.kind === kind)
        entries = [...entries.slice(0, -1), { ...last, text: (last.text + chunk).slice(-TEXT_KEEP) }];
      else if (chunk.trim() !== '')
        entries = [...entries, { kind, id: `s${++madeText}`, text: chunk }].slice(-ENTRY_KEEP);
    },
    tool(call, isRonten) {
      const state = STATES[call.status ?? ''] ?? 'running';
      const known = byCall.get(call.id);
      const ronten = rontenToolOf(call, isRonten);
      if (ronten !== null) {
        if (known !== undefined && ofRonten.has(known)) {
          // 中身と結果は呼び出しから。呼ばれずに終わった（断られた・入力の誤り）ものだけ、ここで閉じる
          const waiting = announced.some((x) => x.id === known);
          if (state === 'running' || !waiting) return;
          announced = announced.filter((x) => x.id !== known);
          patch(known, { state, output: orNull(call.output) });
          return;
        }
        const called = take(unannounced, ronten);
        // 名前があとから届いて、別の道具として出していたもの（Claude・opencode）は、書き直す
        if (known !== undefined && called !== undefined) entries = entries.filter((e) => e.id !== known);
        const said = { title: rontenStep(ronten), lines: [], input: null, output: null, state };
        const id = called ?? known ?? add(said);
        if (called === undefined) {
          patch(id, said);
          if (state === 'running') announced.push({ id, name: ronten });
        }
        ofRonten.add(id);
        byCall.set(call.id, id);
        return;
      }
      const command = commandOf(call.input);
      const said = {
        title: tidy(stepText({ ...call, title: tidy(call.title) })),
        lines: [],
        input: orNull(command ?? (call.input === undefined ? null : JSON.stringify(call.input, null, 2))),
        output: orNull(call.output),
        state,
      };
      if (known === undefined) byCall.set(call.id, add(said));
      else patch(known, said);
    },
    ronten(name, said) {
      const known = take(announced, name);
      const next = { title: said ? visible(said.title) : undefined, lines: said ? said.lines.map(clip) : [] };
      const id =
        known ?? add({ title: next.title ?? rontenStep(name), lines: [], input: null, output: null, state: 'running' });
      ofRonten.add(id);
      if (known === undefined) unannounced.push({ id, name });
      patch(id, { lines: next.lines, ...(next.title === undefined ? {} : { title: next.title }) });
      return (r) =>
        patch(id, { state: r.ok ? 'done' : 'failed', output: orNull(r.ok ? r.value : r.errors.join('\n')) });
    },
  };
}
