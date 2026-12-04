// live の画面とサーバーの通信（`/api/state`・`/api/op`）。fetch の Fault（つながらない・読めない）は、ここで受け止めて、短い日本語の文にする。
import type { HumanOp, View } from '../shared/model';

/** どの呼び出しも、成功すれば新しい view を返す。`offline` はサーバーにつながらない（画面のサーバーが止まっている） */
export type Reply =
  | { readonly ok: true; readonly view: View }
  | { readonly ok: false; readonly error: string; readonly offline?: boolean };

export interface RontenApi {
  state(): Promise<Reply>;
  op(op: HumanOp): Promise<Reply>;
}

export function createHttpApi(base = ''): RontenApi {
  return {
    state: () => call(`${base}/api/state`, null, (body) => body),
    op: (op) => call(`${base}/api/op`, op, viewOf),
  };
}

function viewOf(body: unknown): unknown {
  return typeof body === 'object' && body !== null && 'view' in body ? body.view : undefined;
}

async function call(url: string, payload: unknown, pick: (body: unknown) => unknown): Promise<Reply> {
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
  const view = pick(body);
  if (!isView(view)) return { ok: false, error: 'サーバーの応答の形が違います' };
  return { ok: true, view };
}

function isView(raw: unknown): raw is View {
  return typeof raw === 'object' && raw !== null && 'issues' in raw && Array.isArray(raw.issues);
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
