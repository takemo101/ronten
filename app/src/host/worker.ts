// Cloudflare Workers の入口。バインディング：`HOST`（Durable Object。案件の写し）・`ASSETS`（静的アセット：app.html と assets/）、
// 変数：`RONTEN_AUTH`（basic｜access）・`RONTEN_ACCESS_TEAM`・`RONTEN_ACCESS_AUD`、シークレット：`RONTEN_USERS`。
// すべての要求を、名前 "ronten" の 1 つの Durable Object に渡す（書き手は 1 か所。認証・画面・MCP も、その中のアプリが受ける）。
import type { HostEnv } from './durable-object';

// Wrangler は、この名前でクラスを見つける（durable_objects.bindings の class_name）
export { RontenHostDurableObject } from './durable-object';

interface DurableNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

interface WorkerEnv extends HostEnv {
  readonly HOST?: DurableNamespaceLike;
}

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> | Response {
    if (env.HOST === undefined)
      return new Response(
        'ronten: HOST（Durable Objects）が設定されていません。ronten host deploy で設定してください。\n',
        {
          status: 503,
          headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
        },
      );
    return env.HOST.get(env.HOST.idFromName('ronten')).fetch(request);
  },
};
