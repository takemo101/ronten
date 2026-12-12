// `host` のコマンド群（ホスト型：Cloudflare Workers に写しを置き、チームの人の op を手元に取り込む。手元が正本）。
// init・deploy はデプロイの材料と wrangler、dev は手元のホスト、publish・pull・status・key はホストの /api/host/*。
// 秘密（パスワード・トークン・API キー）は出力に出さない（API キーは --out のファイルにだけ書く）。
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  assertNever,
  fail,
  hostUsersProblems,
  KEY_SCOPES,
  type KeyScope,
  ok,
  type Result,
  STATE_VERSION,
} from '../shared';
import { writeFileAtomic } from '../store/files';
import {
  HOST_AUTHS,
  type HostAuth,
  type HostConfig,
  hostSnapshot,
  type ImportedOp,
  importHostOps,
  readHostConfig,
  type SkippedOp,
  saveHostTarget,
} from '../store/host';
import { parseJsonWith } from '../store/parse';
import { configFile, hostDeployDir, hostDevDir } from '../store/paths';
import type { Args, HostSub } from './args';
import { failure, type Output } from './commands';
import type { CliContext, ProcessRequest } from './context';
import { credentialsFrom, HostClient, type HostFailure, normalizeHostUrl } from './hostClient';

const SUBS: readonly HostSub[] = ['init', 'deploy', 'dev', 'publish', 'pull', 'status', 'key'];
const isSub = (s: string | undefined): s is HostSub => SUBS.some((x) => x === s);

/** `host <サブコマンド>`。dev は止まるまで返らない（動き始めたことは ctx.host.print で出す。返す値は無い） */
export async function host(root: string, args: Args, ctx: CliContext): Promise<Output | undefined> {
  const sub = args.pos[0];
  if (!isSub(sub))
    return failure([
      sub === undefined ? 'host のサブコマンドを書いてください' : `host の知らないサブコマンドです：${sub}`,
      `使えるもの：${SUBS.join('・')}（--help で使い方）`,
    ]);
  const rest = args.pos.slice(1);
  if (sub !== 'key' && rest.length > 0) return failure([`余分な引数があります：${rest.join(' ')}`]);
  switch (sub) {
    case 'init':
      return init(root, args, ctx);
    case 'deploy':
      return deploy(root, args, ctx);
    case 'dev':
      return dev(root, args, ctx);
    case 'publish':
      return publish(root, args, ctx);
    case 'pull':
      return pull(root, args, ctx);
    case 'status':
      return status(root, args, ctx);
    case 'key':
      return key(root, args, ctx);
    default:
      return assertNever(sub, 'host の未知のサブコマンド');
  }
}

const hasProject = (root: string): boolean => fs.existsSync(configFile(root));
const NO_PROJECT = '.ronten/config.json がありません。先に ronten init してください';

const parseAuth = (text: string): Result<HostAuth, string> => {
  const auth = HOST_AUTHS.find((a) => a === text.trim());
  return auth ? ok(auth) : fail(`--auth は basic か access です（"${text}"）`);
};

// ---------- init ----------

const NAME_PLACEHOLDER = '__WORKER_NAME__';
/** Worker の名前：小文字・数字・ハイフン（両端はハイフンでない）。63 文字まで */
const WORKER_NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** wrangler が作る作業の置き場と、ビルドの写し（host init --force で作り直せる）は Git に入れない */
const DEPLOY_GITIGNORE = '.wrangler/\nnode_modules/\nworker.js\npublic/\n';

/** フォルダの名前から Worker の名前（`ronten-<名前>`。使えない文字は `-`） */
function workerNameFrom(dir: string): string {
  const slug = dir
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `ronten${slug ? `-${slug}` : ''}`.slice(0, 63).replace(/-+$/, '');
}

/** dir の下のファイルの相対パス（`/` 区切り） */
function filesUnder(dir: string, prefix = ''): string[] {
  return fs.readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap((e) => {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    return e.isDirectory() ? filesUnder(dir, rel) : e.isFile() ? [rel] : [];
  });
}

function init(root: string, args: Args, ctx: CliContext): Output {
  if (!hasProject(root)) return failure([NO_PROJECT]);
  const name = args.flags.name ?? workerNameFrom(path.basename(root));
  if (!WORKER_NAME.test(name))
    return failure([
      `--name が使えません：${JSON.stringify(name)}（小文字・数字・ハイフン。両端はハイフンにしない。63 文字まで）`,
    ]);
  const tpl = ctx.host.templateDir;
  const needs = [path.join(tpl, 'worker.js'), path.join(tpl, 'wrangler.template.jsonc'), ctx.publicDir];
  const lacking = needs.filter((f) => !fs.existsSync(f));
  if (lacking.length)
    return failure([
      `ホスト型の部品がありません：${lacking.join('・')}（ronten を入れ直してください。ソースからなら pnpm build）`,
    ]);
  const dir = hostDeployDir(root);
  const refreshed = ['worker.js', ...filesUnder(ctx.publicDir).map((f) => `public/${f}`)];
  const kept = ['wrangler.jsonc', '.gitignore'].filter((f) => fs.existsSync(path.join(dir, f)));
  const existing = [...refreshed.filter((f) => fs.existsSync(path.join(dir, f))), ...kept];
  if (existing.length && !args.flags.force)
    return failure([
      `.ronten/host/ に既にファイルがあります（${existing.slice(0, 3).join('・')}${existing.length > 3 ? ' ほか' : ''}）。上書きしません`,
      'worker.js・public/ を新しい版にするなら --force（wrangler.jsonc・.gitignore は残します）',
    ]);
  for (const rel of refreshed) {
    const from = rel.startsWith('public/')
      ? path.join(ctx.publicDir, rel.slice('public/'.length))
      : path.join(tpl, rel);
    const to = path.join(dir, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
  const made = [...refreshed];
  if (!kept.includes('wrangler.jsonc')) {
    const template = fs.readFileSync(path.join(tpl, 'wrangler.template.jsonc'), 'utf8');
    writeFileAtomic(path.join(dir, 'wrangler.jsonc'), template.replaceAll(NAME_PLACEHOLDER, name));
    made.push('wrangler.jsonc');
  }
  if (!kept.includes('.gitignore')) {
    writeFileAtomic(path.join(dir, '.gitignore'), DEPLOY_GITIGNORE);
    made.push('.gitignore');
  }
  return {
    ok: true,
    dir,
    ...(kept.includes('wrangler.jsonc') ? {} : { name }),
    files: made,
    kept,
    next: [
      'Cloudflare にログインする（初めてだけ）：npx --yes wrangler login',
      'ホストに入れる人を決める（1 行 1 人「名前:パスワード」）：users.txt を作り、リポジトリに入れない',
      'デプロイする：ronten host deploy --users-file users.txt',
      '写す：RONTEN_HOST_USER=… RONTEN_HOST_PASSWORD=… ronten host publish',
      '手元で試すだけなら：RONTEN_USERS=名前:パスワード ronten host dev',
    ],
  };
}

// ---------- deploy ----------

const WRANGLER = ['--yes', 'wrangler'] as const;
const USERS_SECRET = 'RONTEN_USERS';
const VAR_AUTH = 'RONTEN_AUTH';
const VAR_TEAM = 'RONTEN_ACCESS_TEAM';
const VAR_AUD = 'RONTEN_ACCESS_AUD';
const WORKERS_URL = /https:\/\/[A-Za-z0-9._-]+\.workers\.dev/;
const TEAM = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const AUD = /^[0-9a-fA-F]{32,64}$/;
const TAIL_LINES = 12;

/** JSONC → JSON の文字（文字列の中は触らない）。コメントと末尾のカンマを除く */
function stripJsonc(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i] ?? '';
    const next = text[i + 1];
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      out += ch;
      i++;
    }
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

const wranglerSchema = z.looseObject({
  name: z.string().min(1),
  vars: z.record(z.string(), z.unknown()).optional(),
});

/** wrangler の出力から秘密を伏せ、最後の数行だけにする */
function tail(out: { readonly stdout: string; readonly stderr: string }, secrets: readonly string[]): string {
  let text = `${out.stdout}\n${out.stderr}`;
  for (const s of secrets) if (s.length >= 4) text = text.replaceAll(s, '***');
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '')
    .slice(-TAIL_LINES)
    .join('\n');
}

/** 名簿の中の伏せる文字（行そのものと、basic のパスワード） */
const secretsOf = (users: string): string[] =>
  users
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'))
    .flatMap((l) => [l, l.slice(l.indexOf(':') + 1)]);

interface Step {
  readonly label: string;
  readonly args: readonly string[];
  readonly stdin?: string;
}

async function deploy(root: string, args: Args, ctx: CliContext): Promise<Output> {
  const dir = hostDeployDir(root);
  const file = path.join(dir, 'wrangler.jsonc');
  if (!fs.existsSync(file))
    return failure(['.ronten/host/wrangler.jsonc がありません。先に ronten host init してください']);
  const text = fs.readFileSync(file, 'utf8');
  const wrangler = parseJsonWith(wranglerSchema, stripJsonc(text), '.ronten/host/wrangler.jsonc');
  if (!wrangler.ok) return failure(wrangler.errors);
  const vars = wrangler.value.vars ?? {};
  const textVar = (k: string): string | undefined => (typeof vars[k] === 'string' ? vars[k] : undefined);
  const saved = readHostConfig(root);
  if (!saved.ok) return failure(saved.errors);

  // 何かを書く前に、入力をすべて検査する（方式・チーム名・AUD・名簿）
  const errors: string[] = [];
  const warnings: string[] = [];
  const given = args.flags.auth === undefined ? undefined : parseAuth(args.flags.auth);
  if (given && !given.ok) errors.push(...given.errors);
  const before: HostAuth = saved.value?.auth ?? (textVar(VAR_AUTH) === 'access' ? 'access' : 'basic');
  const mode: HostAuth = given?.ok ? given.value : before;
  const wanted: Record<string, string> = { [VAR_AUTH]: mode };
  if (mode === 'basic') {
    if (args.flags.accessTeam !== undefined || args.flags.accessAud !== undefined)
      errors.push('--access-team・--access-aud は --auth access のときだけ使えます');
  } else {
    const team = (args.flags.accessTeam ?? textVar(VAR_TEAM) ?? '').trim().toLowerCase();
    if (team === '')
      errors.push('--auth access には --access-team <チーム名>（Zero Trust のチーム名。例：myteam）が要ります');
    else if (!TEAM.test(team)) errors.push(`--access-team はチーム名だけです（例：myteam。"${team}"）`);
    else wanted[VAR_TEAM] = team;
    const aud = (args.flags.accessAud ?? textVar(VAR_AUD) ?? '').trim();
    if (aud === '')
      warnings.push(
        'AUD（--access-aud）がまだありません。Access のアプリケーションを作り、AUD を渡してもう一度 deploy するまで、ホストは 503 です',
      );
    else if (!AUD.test(aud))
      errors.push('--access-aud は Access のアプリケーションの AUD タグ（16 進の 32〜64 文字）です');
    else wanted[VAR_AUD] = aud;
  }
  let users: string | undefined;
  if (args.flags.usersFile !== undefined) {
    const from = path.resolve(ctx.cwd, args.flags.usersFile);
    if (!fs.existsSync(from)) errors.push(`--users-file ${from} がありません`);
    else users = fs.readFileSync(from, 'utf8');
  } else users = ctx.host.env(USERS_SECRET) || undefined;
  if (users !== undefined) errors.push(...hostUsersProblems(mode, users));
  else if (mode !== before)
    errors.push(
      `認証の方式を ${mode} に切り替えるので、ホストに入れる人の名簿を --users-file か環境変数 RONTEN_USERS で渡し直してください`,
    );
  else warnings.push('RONTEN_USERS を渡していないので変えません（まだ登録していなければ、ホストは 503 です）');
  if (errors.length) return failure(errors);

  const changed = Object.keys(wanted).filter((k) => textVar(k) !== wanted[k]);
  const notes = changed.length
    ? [`wrangler.jsonc の vars に書く（秘密ではない）：${changed.map((k) => `${k}=${wanted[k]}`).join('・')}`]
    : [];
  const steps: Step[] = [
    { label: 'デプロイする', args: ['deploy'] },
    ...(users === undefined
      ? []
      : [{ label: 'ホストに入れる人を設定する', args: ['secret', 'put', USERS_SECRET], stdin: users }]),
  ];
  const shown = steps.map(
    (s) =>
      `npx ${[...WRANGLER, ...s.args].join(' ')}${s.stdin === undefined ? '' : '  （値は標準入力で渡します。伏せています）'}`,
  );
  if (args.flags.dryRun) return { ok: true, dryRun: true, cwd: dir, auth: mode, commands: shown, notes, warnings };

  if (changed.length) {
    // wrangler.jsonc を組み直す（コメントは消える）
    const next = { ...wrangler.value, vars: { ...vars, ...wanted } };
    writeFileAtomic(file, `${JSON.stringify(next, null, 2)}\n`);
    if (/\/\/|\/\*/.test(text)) warnings.push('wrangler.jsonc を組み直したので、コメントが消えました');
  }
  const secrets = users === undefined ? [] : secretsOf(users);
  const done: string[] = [];
  let url: string | undefined;
  for (const step of steps) {
    const req: ProcessRequest = { command: 'npx', args: [...WRANGLER, ...step.args], cwd: dir, stdin: step.stdin };
    const out = await ctx.host.run(req);
    if (out.code !== 0)
      return {
        ...failure([`wrangler の「${step.label}」に失敗しました（終了コード ${out.code}）`, tail(out, secrets)]),
        done,
      };
    done.push(step.label);
    if (step.args[0] === 'deploy') url = WORKERS_URL.exec(`${out.stdout}\n${out.stderr}`)?.[0];
  }
  const target = url ?? saved.value?.url;
  if (target !== undefined) {
    const r = await saveHostTarget(root, target, mode);
    if (!r.ok) return { ...failure(r.errors), done };
  }
  if (url === undefined)
    warnings.push(
      'デプロイの出力から URL を読み取れませんでした。Cloudflare の画面で URL を確かめ、host publish --url <URL> で渡してください',
    );
  return {
    ok: true,
    dir,
    url: target ?? null,
    auth: mode,
    done,
    notes,
    warnings,
    next: ['写す：RONTEN_HOST_USER=… RONTEN_HOST_PASSWORD=… ronten host publish'],
  };
}

// ---------- dev ----------

const DEV_PORT = 8787;

async function dev(root: string, args: Args, ctx: CliContext): Promise<Output | undefined> {
  const env = (k: string): string | undefined => ctx.host.env(k) || undefined;
  const authText = env('RONTEN_AUTH');
  const parsed = authText === undefined ? ok<HostAuth>('basic') : parseAuth(authText);
  if (!parsed.ok) return failure(parsed.errors.map((e) => `RONTEN_AUTH：${e}`));
  const auth = parsed.value;
  const users = env(USERS_SECRET);
  if (users === undefined)
    return failure([
      auth === 'basic'
        ? 'ホストに入れる人を環境変数 RONTEN_USERS に入れてください（1 行 1 人「名前:パスワード」）。例：RONTEN_USERS=me:secret ronten host dev'
        : 'ホストに入れる人を環境変数 RONTEN_USERS に入れてください（メールアドレスか token:<クライアント ID>）',
    ]);
  const problems = hostUsersProblems(auth, users);
  if (problems.length) return failure(problems);
  const server = await ctx.host.startDev({
    dir: hostDevDir(root),
    port: args.flags.port ?? DEV_PORT,
    publicDir: ctx.publicDir,
    users,
    auth,
    accessTeam: env(VAR_TEAM),
    accessAud: env(VAR_AUD),
    accessJwksFile: env('RONTEN_ACCESS_JWKS_FILE'),
  });
  ctx.host.print(
    JSON.stringify({
      ok: true,
      url: server.url,
      auth,
      dir: hostDevDir(root),
      note: '手元のホストです（127.0.0.1 だけ）。Ctrl-C で止まります',
      next: `RONTEN_HOST_USER=… RONTEN_HOST_PASSWORD=… ronten host publish --url ${server.url}`,
    }),
  );
  await ctx.host.interrupted();
  await server.close();
  return undefined;
}

// ---------- publish・pull・status ----------

/** ホストの失敗を文にする */
const messages = (failures: readonly HostFailure[]): string[] => failures.flatMap((f) => f.errors);

interface Connection {
  readonly client: HostClient;
  readonly config: HostConfig;
}

/** 接続先（--url・--auth か host.json）と、環境変数の証明でつなぐ。--url・--auth が変わっていれば host.json に書く */
async function connect(root: string, args: Args, ctx: CliContext): Promise<Result<Connection, string>> {
  if (!hasProject(root)) return fail(NO_PROJECT);
  const saved = readHostConfig(root);
  if (!saved.ok) return saved;
  const given = args.flags.url === undefined ? undefined : normalizeHostUrl(args.flags.url);
  if (given && !given.ok) return given;
  const auth = args.flags.auth === undefined ? undefined : parseAuth(args.flags.auth);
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

/** ホストの op を読んで取り込み（store）、取り込んだところまで ack する（ack の失敗は、次の pull で取り直せるので注意だけ） */
async function pullOnce(root: string, client: HostClient, ctx: CliContext): Promise<Result<PullOutcome, string>> {
  const saved = readHostConfig(root);
  if (!saved.ok) return saved;
  const ops = await client.ops(saved.value?.pulled ?? 0);
  if (!ops.ok) return fail(...messages(ops.errors));
  const imported = await importHostOps(root, ops.value, ctx.clock);
  if (!imported.ok) return imported;
  const { pulled } = imported.value;
  const warnings: string[] = [];
  if (pulled > 0) {
    const acked = await client.ack(pulled);
    if (!acked.ok)
      warnings.push(
        `取り込みは済みましたが、ホストへの知らせ（ack）に失敗しました：${messages(acked.errors).join('・')}`,
      );
  }
  return ok({ ...imported.value, warnings });
}

async function pull(root: string, args: Args, ctx: CliContext): Promise<Output> {
  const conn = await connect(root, args, ctx);
  if (!conn.ok) return failure(conn.errors);
  const r = await pullOnce(root, conn.value.client, ctx);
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

async function publish(root: string, args: Args, ctx: CliContext): Promise<Output> {
  const conn = await connect(root, args, ctx);
  if (!conn.ok) return failure(conn.errors);
  const { client, config } = conn.value;
  const applied: ImportedOp[] = [];
  const skipped: SkippedOp[] = [];
  const warnings: string[] = [];
  for (let attempt = 1; attempt <= PUBLISH_ATTEMPTS; attempt++) {
    const pulled = await pullOnce(root, client, ctx);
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
        ...messages(r.errors),
        'ホストの ronten の版が手元と違います。ronten host init --force と ronten host deploy でホストを新しくしてください',
      ]);
    if (conflict !== 'pending') return failure(messages(r.errors));
  }
  return failure([
    `ホストで op が続けて増えたので、${PUBLISH_ATTEMPTS} 回やり直しても写せませんでした。少し待ってもう一度 host publish してください`,
  ]);
}

async function status(root: string, args: Args, ctx: CliContext): Promise<Output> {
  const conn = await connect(root, args, ctx);
  if (!conn.ok) return failure(conn.errors);
  const r = await conn.value.client.status();
  if (!r.ok) return failure(messages(r.errors));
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

// ---------- key ----------

const KEY_SUBS = ['add', 'list', 'delete'] as const;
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

async function key(root: string, args: Args, ctx: CliContext): Promise<Output> {
  const sub = KEY_SUBS.find((s) => s === args.pos[1]);
  if (sub === undefined)
    return failure([
      args.pos[1] === undefined
        ? 'host key のサブコマンドを書いてください'
        : `host key の知らないサブコマンドです：${args.pos[1]}`,
      `使えるもの：${KEY_SUBS.join('・')}`,
    ]);
  const id = args.pos[2];
  if (sub !== 'delete' && id !== undefined) return failure([`余分な引数があります：${id}`]);
  if (
    sub !== 'add' &&
    (args.flags.name !== undefined ||
      args.flags.scope !== undefined ||
      args.flags.days !== undefined ||
      args.flags.expires !== undefined ||
      args.flags.out !== undefined ||
      args.flags.force)
  )
    return failure(['--name・--scope・--days・--expires・--out・--force は host key add だけで使えます']);
  if (sub === 'delete' && id === undefined)
    return failure(['消すキーの ID を書いてください（host key list で確かめる）']);

  // add：秘密を書くファイルを、キーを作る前に確かめる（作ったあとで書けないと、秘密が失われる）
  let out: string | undefined;
  let scope: KeyScope = 'read';
  let expiresAt: string | null = null;
  if (sub === 'add') {
    const errors: string[] = [];
    const name = args.flags.name?.trim();
    if (!name) errors.push('--name <名前>（見分けるための名前）が要ります');
    if (args.flags.scope !== undefined) {
      const given = KEY_SCOPES.find((s) => s === args.flags.scope?.trim());
      if (given === undefined) errors.push(`--scope は read か write です（"${args.flags.scope}"）`);
      else scope = given;
    }
    expiresAt = keyExpiry(args, ctx.clock.now(), errors);
    if (args.flags.out === undefined)
      errors.push('--out <ファイル> が要ります。キーの秘密は画面に出さず、このファイル（権限 600）にだけ書きます');
    else {
      out = path.resolve(ctx.cwd, args.flags.out);
      if (fs.existsSync(out) && !args.flags.force) errors.push(`${out} は既にあります。上書きするなら --force`);
    }
    if (errors.length) return failure(errors);
  }
  const conn = await connect(root, args, ctx);
  if (!conn.ok) return failure(conn.errors);
  const { client } = conn.value;
  switch (sub) {
    case 'list': {
      const r = await client.listKeys();
      return r.ok ? { ok: true, total: r.value.length, keys: r.value } : failure(messages(r.errors));
    }
    case 'delete': {
      const r = await client.deleteKey(id ?? '');
      return r.ok
        ? { ok: true, id, note: 'キーを消しました。このキーではもう MCP に入れません' }
        : failure(messages(r.errors));
    }
    case 'add': {
      const r = await client.addKey(args.flags.name?.trim() ?? '', scope, expiresAt);
      if (!r.ok) return failure(messages(r.errors));
      const { key: made, secret } = r.value;
      const file = out ?? '';
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeFileAtomic(file, `${secret}\n`, SECRET_MODE);
      fs.chmodSync(file, SECRET_MODE);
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
    }
    default:
      return assertNever(sub, 'host key の未知のサブコマンド');
  }
}
