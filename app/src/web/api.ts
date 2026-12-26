// live・host の画面とサーバーの通信（`/api/state`・`/api/op`・`/api/material/:id`）。fetch の Fault（つながらない・読めない）は、ここで受け止めて、短い日本語の文にする。
// host（ホスト型）は、POST に `X-Requested-With: ronten` を付ける（ホストは合言葉の Cookie でなく Basic 認証か Access で入る。
// その POST の合図）。ログインが切れた・入る権限が無い（401・403）は、開き直してログインするよう知らせる。
// 案件のまとめは、画面が view から組む（shared の requirementsDoc）ので、サーバーには聞かない。
// host だけ：MCP の API キー（`/api/host/keys`）の一覧・作る・消す（createHostKeysApi。応答は wire の形で 1 回だけ確かめる）。
import { type ZodType, z } from 'zod';
import { type HostKey, type KeyAddBody, type KeyCreated, keyCreatedSchema, keyListSchema } from '../shared/host/wire';
import type { MaterialId } from '../shared/ids';
import type { HumanOp, View } from '../shared/model';
import { type AgentId, type AgentSettingKind, type AgentView, agentViewSchema } from '../shared/model/agentView';
import { viewSchema } from '../shared/model/viewSchema';
import { firstProblem } from './boot';

/** 失敗：`offline` はサーバーにつながらない（画面のサーバーが止まっている） */
export type Failed = { readonly ok: false; readonly error: string; readonly offline?: boolean };

/** view を返す呼び出し（state・op）は、成功すれば新しい view を返す */
export type Reply = { readonly ok: true; readonly view: View } | Failed;

/** 資料の本文（Markdown） */
export type TextReply = { readonly ok: true; readonly text: string } | Failed;

export interface RontenApi {
  state(): Promise<Reply>;
  op(op: HumanOp): Promise<Reply>;
  material(id: MaterialId): Promise<TextReply>;
}

/** どの画面のサーバーか：live＝手元（127.0.0.1・合言葉の Cookie）、host＝ホスト型（Basic 認証か Access） */
export type ApiKind = 'live' | 'host';

export function createHttpApi(kind: ApiKind, base = ''): RontenApi {
  return {
    state: () => withView(callOf(kind, 'GET', `${base}/api/state`), (body) => body),
    op: (op) => withView(callOf(kind, 'POST', `${base}/api/op`, op), viewOf),
    material: async (id) => {
      const r = await callOf(kind, 'GET', `${base}/api/material/${encodeURIComponent(id)}`);
      if (!r.ok) return r;
      const text = typeof r.body === 'object' && r.body !== null && 'text' in r.body ? r.body.text : undefined;
      return typeof text === 'string' ? { ok: true, text } : { ok: false, error: 'サーバーの応答の形が違います' };
    },
  };
}

/** 応答の値（失敗は Failed） */
export type Answer<T> = { readonly ok: true; readonly value: T } | Failed;

/** MCP の API キー（host だけ。ホストの社内の人の認証で入る。秘密は作った応答だけ） */
export interface HostKeysApi {
  list(): Promise<Answer<readonly HostKey[]>>;
  create(body: KeyAddBody): Promise<Answer<KeyCreated>>;
  remove(id: string): Promise<Answer<true>>;
}

export function createHostKeysApi(base = ''): HostKeysApi {
  return {
    list: async () => {
      const r = await parsed(callOf('host', 'GET', `${base}/api/host/keys`), keyListSchema);
      return r.ok ? { ok: true, value: r.value.keys } : r;
    },
    create: (body) => parsed(callOf('host', 'POST', `${base}/api/host/keys`, body), keyCreatedSchema),
    remove: async (id) => {
      const r = await callOf('host', 'DELETE', `${base}/api/host/keys/${encodeURIComponent(id)}`);
      return r.ok ? { ok: true, value: true } : r;
    },
  };
}

/** 画面から動かすエージェント（live だけ。どの操作も、そのあとの今を返す） */
export interface AgentApi {
  state(): Promise<Answer<AgentView>>;
  select(agent: AgentId | null): Promise<Answer<AgentView>>;
  /** 選べるモデル・考える深さを読む（エージェントを起こすので、数秒かかる） */
  settings(): Promise<Answer<AgentView>>;
  selectSetting(kind: AgentSettingKind, value: string): Promise<Answer<AgentView>>;
  run(): Promise<Answer<AgentView>>;
  stop(): Promise<Answer<AgentView>>;
  answer(request: number, allow: boolean): Promise<Answer<AgentView>>;
}

const agentReplySchema = z.object({ agent: agentViewSchema });

export function createAgentApi(base = ''): AgentApi {
  const call = async (method: 'GET' | 'POST', path: string, payload?: unknown): Promise<Answer<AgentView>> => {
    const r = await parsed(callOf('live', method, `${base}/api/agent${path}`, payload), agentReplySchema);
    return r.ok ? { ok: true, value: r.value.agent } : r;
  };
  return {
    state: () => call('GET', ''),
    select: (agent) => call('POST', '/select', { agent }),
    settings: () => call('POST', '/settings'),
    selectSetting: (kind, value) => call('POST', '/setting', { kind, value }),
    run: () => call('POST', '/run'),
    stop: () => call('POST', '/stop'),
    answer: (request, allow) => call('POST', '/answer', { request, allow }),
  };
}

async function parsed<T>(reply: Promise<Called>, schema: ZodType<T>): Promise<Answer<T>> {
  const r = await reply;
  if (!r.ok) return r;
  const body = schema.safeParse(r.body);
  return body.success ? { ok: true, value: body.data } : { ok: false, error: 'サーバーの応答の形が違います' };
}

function viewOf(body: unknown): unknown {
  return typeof body === 'object' && body !== null && 'view' in body ? body.view : undefined;
}

async function withView(reply: Promise<Called>, pick: (body: unknown) => unknown): Promise<Reply> {
  const r = await reply;
  if (!r.ok) return r;
  const view = viewSchema.safeParse(pick(r.body));
  if (!view.success) return { ok: false, error: `サーバーの応答の形が違います（${firstProblem(view.error)}）` };
  return { ok: true, view: view.data };
}

type Called = { readonly ok: true; readonly body: unknown } | Failed;

/** POST の頭（host はホストの POST の合図を付ける） */
const POST_HEADERS: Readonly<Record<ApiKind, Readonly<Record<string, string>>>> = {
  live: { 'content-type': 'application/json' },
  host: { 'content-type': 'application/json', 'x-requested-with': 'ronten' },
};

const OFFLINE: Readonly<Record<ApiKind, string>> = {
  live: 'サーバーにつながりません。エージェントに『論点ボードを開いて』と言ってください。',
  host: 'ホストにつながりません。少し待ってから、画面を開き直してください。',
};

/** GET の外（POST・DELETE）は、書き込みの頭を付ける。本文は payload があるときだけ */
async function callOf(
  kind: ApiKind,
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  payload?: unknown,
): Promise<Called> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: method === 'GET' ? undefined : POST_HEADERS[kind],
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
  } catch {
    return { ok: false, error: OFFLINE[kind], offline: true };
  }
  // ホストの認証（Basic・Access）は、本文が JSON とは限らないので、本文を読む前に見る
  if (kind === 'host' && (res.status === 401 || res.status === 403)) {
    return {
      ok: false,
      error: `ログインが切れたか、この画面に入る権限がありません（${res.status}）。画面を開き直して、ログインしてください。`,
    };
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { ok: false, error: `サーバーの応答を読めません（${res.status}）` };
  }
  if (res.status === 403) return { ok: false, error: '合言葉が合いません。画面を開き直してください' };
  if (!res.ok) return { ok: false, error: describeErrors(body) ?? `失敗しました（${res.status}）` };
  return { ok: true, body };
}

/** `{ok: false, errors: [...]}` の errors を 1 行に（文字列か、message を持つもの） */
function describeErrors(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('errors' in body) || !Array.isArray(body.errors)) return null;
  const lines = body.errors.map((e: unknown) =>
    typeof e === 'string'
      ? e
      : typeof e === 'object' && e !== null && 'message' in e
        ? String(e.message)
        : JSON.stringify(e),
  );
  return lines.length > 0 ? lines.join('／') : null;
}
