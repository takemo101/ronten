// `host publish`・`host pull`・`host status`：接続先（--url・--auth か .ronten/host.json）につなぎ、写しを置き、ホストの op を取り込む。
// 取り込み（store の importHostOps）は、取ってきた接続先と取り込み済みの番号が排他の中でも同じときだけ書く。
import fs from 'node:fs';
import { fail, ok, type Result, STATE_VERSION } from '../shared';
import {
  type HostConfig,
  hostSnapshot,
  type ImportedOp,
  importHostOps,
  readHostConfig,
  type SkippedOp,
  saveHostTarget,
} from '../store/host';
import { configFile } from '../store/paths';
import type { Args } from './args';
import { failure, type Output } from './commands';
import type { CliContext } from './context';
import { credentialsFrom, HostClient, type HostFailure, normalizeHostUrl, parseHostAuth } from './hostClient';

export const hasProject = (root: string): boolean => fs.existsSync(configFile(root));
export const NO_PROJECT = '.ronten/config.json がありません。先に ronten init してください';

/** ホストの失敗を文にする */
export const hostErrors = (failures: readonly HostFailure[]): string[] => failures.flatMap((f) => f.errors);

interface Connection {
  readonly client: HostClient;
  readonly config: HostConfig;
}

/** 接続先（--url・--auth か host.json）と、環境変数の証明でつなぐ。--url・--auth が変わっていれば host.json に書く */
export async function connect(root: string, args: Args, ctx: CliContext): Promise<Result<Connection, string>> {
  if (!hasProject(root)) return fail(NO_PROJECT);
  const saved = readHostConfig(root);
  if (!saved.ok) return saved;
  const given = args.flags.url === undefined ? undefined : normalizeHostUrl(args.flags.url);
  if (given && !given.ok) return given;
  const auth = args.flags.auth === undefined ? undefined : parseHostAuth(args.flags.auth);
  if (auth && !auth.ok) return auth;
  const url = given?.value ?? saved.value?.url;
  if (url === undefined)
    return fail(
      'ホストの URL がありません。--url <URL> を付けてください（host deploy のあとは .ronten/host.json にあります）',
    );
  const mode = auth?.value ?? saved.value?.auth ?? 'basic';
  const credentials = credentialsFrom(mode, ctx.host.env);
  if (!credentials.ok) return credentials;
  let config = saved.value;
  if (config === null || config.url !== url || config.auth !== mode) {
    const r = await saveHostTarget(root, url, mode);
    if (!r.ok) return r;
    config = r.value;
  }
  return ok({ client: new HostClient(url, credentials.value, ctx.host.fetch), config });
}

interface PullOutcome {
  readonly applied: readonly ImportedOp[];
  readonly skipped: readonly SkippedOp[];
  readonly pulled: number;
  readonly warnings: readonly string[];
}

/**
 * ホストの op を読んで取り込み（store）、取り込んだところまで ack する（ack の失敗は、次の pull で取り直せるので注意だけ）。
 * 取り込みは、取ってきた接続先（conn の URL）と取り込み済みの番号が、排他の中でも同じときだけ（違えば何も書かない）
 */
async function pullOnce(root: string, conn: Connection, ctx: CliContext): Promise<Result<PullOutcome, string>> {
  const { client } = conn;
  const saved = readHostConfig(root);
  if (!saved.ok) return saved;
  const after = saved.value?.pulled ?? 0;
  const ops = await client.ops(after);
  if (!ops.ok) return fail(...hostErrors(ops.errors));
  const imported = await importHostOps(root, { url: conn.config.url, pulled: after }, ops.value, ctx.clock);
  if (!imported.ok) return imported;
  const { pulled } = imported.value;
  const warnings: string[] = [];
  if (pulled > 0) {
    const acked = await client.ack(pulled);
    if (!acked.ok)
      warnings.push(
        `取り込みは済みましたが、ホストへの知らせ（ack）に失敗しました：${hostErrors(acked.errors).join('・')}`,
      );
  }
  return ok({ ...imported.value, warnings });
}

export async function pull(root: string, args: Args, ctx: CliContext): Promise<Output> {
  const conn = await connect(root, args, ctx);
  if (!conn.ok) return failure(conn.errors);
  const r = await pullOnce(root, conn.value, ctx);
  if (!r.ok) return failure(r.errors);
  return {
    ok: true,
    url: conn.value.config.url,
    ...r.value,
    ...(r.value.applied.some((a) => a.kind === 'human')
      ? { next: '人の op は受信箱に入りました。AI は ronten pull で受け取ります' }
      : {}),
  };
}

/** 409 pending（publish のあいだにホストで op が増えた）のやり直しの回数 */
const PUBLISH_ATTEMPTS = 3;

export async function publish(root: string, args: Args, ctx: CliContext): Promise<Output> {
  const conn = await connect(root, args, ctx);
  if (!conn.ok) return failure(conn.errors);
  const { client, config } = conn.value;
  const applied: ImportedOp[] = [];
  const skipped: SkippedOp[] = [];
  const warnings: string[] = [];
  for (let attempt = 1; attempt <= PUBLISH_ATTEMPTS; attempt++) {
    const pulled = await pullOnce(root, conn.value, ctx);
    if (!pulled.ok) return failure(pulled.errors);
    applied.push(...pulled.value.applied);
    skipped.push(...pulled.value.skipped);
    warnings.push(...pulled.value.warnings);
    const snap = hostSnapshot(root, ctx.clock.now());
    if (!snap.ok) return failure(snap.errors);
    const r = await client.publish({
      through: pulled.value.pulled,
      version: STATE_VERSION,
      state: snap.value.state,
      config: snap.value.config,
      conversationBasis: snap.value.conversationBasis,
      materials: snap.value.materials,
    });
    if (r.ok)
      return {
        ok: true,
        url: config.url,
        revision: r.value.revision,
        publishedAt: r.value.publishedAt,
        pulled: pulled.value.pulled,
        applied,
        skipped,
        warnings,
      };
    const conflict = r.errors[0]?.conflict;
    if (conflict === 'version')
      return failure([
        ...hostErrors(r.errors),
        'ホストの ronten の版が手元と違います。ronten host init --force と ronten host deploy でホストを新しくしてください',
      ]);
    if (conflict !== 'pending') return failure(hostErrors(r.errors));
  }
  return failure([
    `ホストで op が続けて増えたので、${PUBLISH_ATTEMPTS} 回やり直しても写せませんでした。少し待ってもう一度 host publish してください`,
  ]);
}

export async function status(root: string, args: Args, ctx: CliContext): Promise<Output> {
  const conn = await connect(root, args, ctx);
  if (!conn.ok) return failure(conn.errors);
  const r = await conn.value.client.status();
  if (!r.ok) return failure(hostErrors(r.errors));
  const { config } = conn.value;
  return {
    ok: true,
    url: config.url,
    auth: config.auth,
    pulled: config.pulled,
    host: r.value,
    ...(r.value.version === STATE_VERSION
      ? {}
      : {
          warnings: [
            `ホストの状態の版（${r.value.version}）が手元（${STATE_VERSION}）と違います。ronten host init --force と host deploy でホストを新しくしてください`,
          ],
        }),
  };
}
