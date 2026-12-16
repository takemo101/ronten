// `host init`・`host deploy`・`host dev`：デプロイの材料（.ronten/host/ の worker.js・public/・wrangler.jsonc）と、
// wrangler でのデプロイ・名簿のシークレット、手元のホスト（127.0.0.1）。名簿・パスワードは出力に出さない（wrangler の出力からも伏せる）。
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { hostUsersProblems, ok } from '../shared';
import { writeFileAtomic } from '../store/files';
import { type HostAuth, readHostConfig, saveHostTarget } from '../store/host';
import { parseJsonWith } from '../store/parse';
import { hostDeployDir, hostDevDir } from '../store/paths';
import type { Args } from './args';
import { failure, type Output } from './commands';
import type { CliContext, ProcessRequest } from './context';
import { parseHostAuth } from './hostClient';
import { hasProject, NO_PROJECT } from './hostSync';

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

export function init(root: string, args: Args, ctx: CliContext): Output {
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

export async function deploy(root: string, args: Args, ctx: CliContext): Promise<Output> {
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
  const given = args.flags.auth === undefined ? undefined : parseHostAuth(args.flags.auth);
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

export async function dev(root: string, args: Args, ctx: CliContext): Promise<Output | undefined> {
  const env = (k: string): string | undefined => ctx.host.env(k) || undefined;
  const authText = env('RONTEN_AUTH');
  const parsed = authText === undefined ? ok<HostAuth>('basic') : parseHostAuth(authText);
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
