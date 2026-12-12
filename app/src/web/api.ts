// live の画面とサーバーの通信（`/api/state`・`/api/op`・`/api/material/:id`）。fetch の Fault（つながらない・読めない）は、ここで受け止めて、短い日本語の文にする。
// 案件のまとめは、画面が view から組む（shared の requirementsDoc）ので、サーバーには聞かない。
import type { MaterialId } from '../shared/ids';
import type { HumanOp, View } from '../shared/model';
import { isView } from './boot';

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

export function createHttpApi(base = ''): RontenApi {
  return {
    state: () => withView(call(`${base}/api/state`, null), (body) => body),
    op: (op) => withView(call(`${base}/api/op`, op), viewOf),
    material: async (id) => {
      const r = await call(`${base}/api/material/${encodeURIComponent(id)}`, null);
      if (!r.ok) return r;
      const text = typeof r.body === 'object' && r.body !== null && 'text' in r.body ? r.body.text : undefined;
      return typeof text === 'string' ? { ok: true, text } : { ok: false, error: 'サーバーの応答の形が違います' };
    },
  };
}

function viewOf(body: unknown): unknown {
  return typeof body === 'object' && body !== null && 'view' in body ? body.view : undefined;
}

async function withView(reply: Promise<Called>, pick: (body: unknown) => unknown): Promise<Reply> {
  const r = await reply;
  if (!r.ok) return r;
  const view = pick(r.body);
  if (!isView(view)) return { ok: false, error: 'サーバーの応答の形が違います' };
  return { ok: true, view };
}

type Called = { readonly ok: true; readonly body: unknown } | Failed;

async function call(url: string, payload: unknown): Promise<Called> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: payload === null ? 'GET' : 'POST',
      credentials: 'same-origin',
      headers: payload === null ? undefined : { 'content-type': 'application/json' },
      body: payload === null ? undefined : JSON.stringify(payload),
    });
  } catch {
    return {
      ok: false,
      error: 'サーバーにつながりません。エージェントに『論点ボードを開いて』と言ってください。',
      offline: true,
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
