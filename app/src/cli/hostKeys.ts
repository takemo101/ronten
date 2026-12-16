// `host key add・list・delete`：ホストの MCP の API キー。秘密は出力に出さず、--out のファイル（権限 600）にだけ書く。
// add は、秘密を書くファイルをキーを作る前に確保する（作ったあとで書けないと、秘密は二度と取れない）。
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { assertNever, fail, KEY_SCOPES, type KeyScope, ok, type Result } from '../shared';
import { isFault } from '../store/fault';
import { errnoOf } from '../store/files';
import type { Args, HostCommand } from './args';
import { failure, type Output } from './commands';
import type { CliContext } from './context';
import { connect, hostErrors } from './hostSync';

const SECRET_MODE = 0o600;
const DAY_MS = 86_400_000;
const isoTime = z.iso.datetime({ offset: true });

/** add の期限：--days（今から N 日）か --expires（未来の時刻）。どちらも無ければ null（無期限） */
function keyExpiry(args: Args, now: string, errors: string[]): string | null {
  const { days, expires } = args.flags;
  if (days !== undefined && expires !== undefined) {
    errors.push('--days と --expires は、どちらか 1 つにしてください');
    return null;
  }
  if (days !== undefined) return new Date(Date.parse(now) + days * DAY_MS).toISOString();
  if (expires === undefined) return null;
  if (!isoTime.safeParse(expires.trim()).success) {
    errors.push(`--expires は ISO 8601 の時刻にしてください（例：2027-03-31T23:59:59+09:00。"${expires}"）`);
    return null;
  }
  const ms = Date.parse(expires.trim());
  if (ms <= Date.parse(now)) {
    errors.push(`--expires は未来の時刻にしてください（"${expires}"）`);
    return null;
  }
  return new Date(ms).toISOString();
}

/** 秘密を書くファイル（キーを作る前に確保した。created：ここで新しく作った＝失敗したら消す） */
interface SecretFile {
  readonly file: string;
  readonly fd: number;
  readonly created: boolean;
}

/** 書けない理由（環境のせいの失敗だけ。ほかは ronten の不具合として上げる） */
function faultReason(e: unknown): string {
  if (!isFault(e)) throw e;
  return e.message;
}

/**
 * 秘密を書くファイルを確保する：置き場を作り、無ければ権限 600 で排他的に作る（競合したら既にある）。
 * --force で既にあるなら、書けるかを確かめて開く（中身はキーを作れたときだけ書き換える）
 */
function reserveSecretFile(file: string, force: boolean): Result<SecretFile, string> {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  } catch (e) {
    return fail(`${file} に書けません（${faultReason(e)}）。キーは作っていません`);
  }
  try {
    return ok({ file, fd: fs.openSync(file, 'wx', SECRET_MODE), created: true });
  } catch (e) {
    if (errnoOf(e) !== 'EEXIST') return fail(`${file} に書けません（${faultReason(e)}）。キーは作っていません`);
    if (!force) return fail(`${file} は既にあります。上書きするなら --force`);
  }
  try {
    return ok({ file, fd: fs.openSync(file, 'r+'), created: false });
  } catch (e) {
    return fail(`${file} に書けません（${faultReason(e)}）。キーは作っていません`);
  }
}

/** 確保したファイルに秘密を書く（中身を置き換え、権限 600 に） */
function writeSecret(out: SecretFile, secret: string): Result<void, string> {
  try {
    fs.ftruncateSync(out.fd, 0);
    fs.writeFileSync(out.fd, `${secret}\n`);
    fs.fchmodSync(out.fd, SECRET_MODE);
    return ok(undefined);
  } catch (e) {
    return fail(faultReason(e));
  }
}

/** 確保したファイルを閉じる。キーの秘密を書けなかったときは、ここで作ったファイルを消す */
function releaseSecretFile(out: SecretFile, written: boolean): void {
  fs.closeSync(out.fd);
  if (!written && out.created) fs.rmSync(out.file, { force: true });
}

async function add(root: string, args: Args, ctx: CliContext): Promise<Output> {
  // キーを作る前に、入力をすべて確かめる（作ったあとで書けないと、秘密が失われる）
  const errors: string[] = [];
  const name = args.flags.name?.trim();
  if (!name) errors.push('--name <名前>（見分けるための名前）が要ります');
  let scope: KeyScope = 'read';
  if (args.flags.scope !== undefined) {
    const given = KEY_SCOPES.find((s) => s === args.flags.scope?.trim());
    if (given === undefined) errors.push(`--scope は read か write です（"${args.flags.scope}"）`);
    else scope = given;
  }
  const expiresAt = keyExpiry(args, ctx.clock.now(), errors);
  let file: string | undefined;
  if (args.flags.out === undefined)
    errors.push('--out <ファイル> が要ります。キーの秘密は画面に出さず、このファイル（権限 600）にだけ書きます');
  else {
    file = path.resolve(ctx.cwd, args.flags.out);
    if (fs.existsSync(file) && !args.flags.force) errors.push(`${file} は既にあります。上書きするなら --force`);
  }
  if (errors.length || !name || file === undefined) return failure(errors);
  const conn = await connect(root, args, ctx);
  if (!conn.ok) return failure(conn.errors);
  const { client } = conn.value;
  const reserved = reserveSecretFile(file, args.flags.force);
  if (!reserved.ok) return failure(reserved.errors);
  const out = reserved.value;
  let written = false;
  try {
    const r = await client.addKey(name, scope, expiresAt);
    if (!r.ok) return failure(hostErrors(r.errors));
    const { key: made, secret } = r.value;
    const w = writeSecret(out, secret);
    if (!w.ok) {
      // 秘密は二度と取れないので、使えないキーをホストに残さない
      const removed = await client.deleteKey(made.id);
      return failure([
        `${file} に秘密を書けませんでした（${w.errors.join('・')}）`,
        removed.ok
          ? `ホストのキー ${made.id} は消しました。置き場を確かめて、もう一度 host key add してください`
          : `ホストのキー ${made.id} を消せませんでした（${hostErrors(removed.errors).join('・')}）。host key delete ${made.id} で消してください`,
      ]);
    }
    written = true;
    return {
      ok: true,
      key: made,
      ...(made.expiresAt === null ? { unlimited: true } : {}),
      out: file,
      note:
        'キーの秘密は --out のファイルにだけ書きました（権限 600。二度と出せません）。MCP には Authorization: Bearer <キー> で渡します' +
        (made.expiresAt === null
          ? '。期限はありません（使わなくなったら host key delete で消してください）'
          : `。期限は ${made.expiresAt} まで`) +
        (scope === 'write'
          ? '。write のキーで書いた AI の op は、ronten host pull で手元に入ります（往復の記録にキーの名前）'
          : ''),
    };
  } finally {
    releaseSecretFile(out, written);
  }
}

/** `host key add・list・delete`（サブコマンド・キーの ID・add だけのオプションは argsFor が確かめた） */
export async function key(
  root: string,
  command: Extract<HostCommand, { readonly sub: 'key' }>,
  args: Args,
  ctx: CliContext,
): Promise<Output> {
  switch (command.key) {
    case 'add':
      return add(root, args, ctx);
    case 'list': {
      const conn = await connect(root, args, ctx);
      if (!conn.ok) return failure(conn.errors);
      const r = await conn.value.client.listKeys();
      return r.ok ? { ok: true, total: r.value.length, keys: r.value } : failure(hostErrors(r.errors));
    }
    case 'delete': {
      const conn = await connect(root, args, ctx);
      if (!conn.ok) return failure(conn.errors);
      const { id } = command;
      const r = await conn.value.client.deleteKey(id);
      return r.ok
        ? { ok: true, id, note: 'キーを消しました。このキーではもう MCP に入れません' }
        : failure(hostErrors(r.errors));
    }
    default:
      return assertNever(command, 'host key の未知のサブコマンド');
  }
}
