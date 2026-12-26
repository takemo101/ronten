// 画面から動かすエージェント（判断 37）：選んだエージェントを、頼まれたときに起こし、画面の操作（受信箱）を渡して、終わるまで見る。
// 1 回の流れ：起こす・会話を始める（前の会話があれば続きから）→ 受信箱を往復にして受け取る → 頼む → 途中の文・していること・許可を画面に出す
// → 答えの note が無い問いには、最後の文を答えとして書く。動いている間に来た問いは、終わったら続けて渡す。
// 起こすのは人が頼んだとき（問い・「続けて」）だけ。決定の確定などは、次に頼んだときに一緒に渡す（押すたびに AI を動かさない）。
import fs from 'node:fs';
import path from 'node:path';
import {
  AGENT_SETTING_KINDS,
  type AgentId,
  type AgentOption,
  type AgentSettingKind,
  type AgentView,
  applyInputSchema,
  buildDigest,
  buildView,
  type Clock,
  openAsks,
  type Result,
  type ViewMessage,
} from '../../shared';
import { readAgentChoice, writeAgentChoice } from '../../store/agent';
import { isFault } from '../../store/fault';
import { aiWaiting } from '../../store/live';
import { isProjectFile, materialReader } from '../../store/materials';
import { RONTEN_DIR } from '../../store/paths';
import { applyAi, pullHumanRounds, readProject } from '../../store/project';
import { type ActivityLog, createActivityLog, type ToolSaid } from './activity';
import { AcpClosed, type AcpConnection, AcpRemote, connectAcp } from './connection';
import { decide, outcomeOf, readToolCall, requestText, type ToolCall } from './permission';
import { AGENT_PROFILES, type AgentProfile, locateAgent, MCP_NAME, searchDirs } from './profiles';
import { promptOf, type TurnKind } from './prompt';
import { canSandbox, sandboxed } from './sandbox';
import { type AgentSettings, readSettings } from './settings';

export interface AgentRunnerOptions {
  readonly root: string;
  readonly clock: Clock;
  readonly version: string;
  /** エージェントに渡す ronten の MCP（この画面のサーバー）の URL と合言葉 */
  readonly mcp: { readonly url: string; readonly token: string };
  /** 差し替え口（テスト：偽のエージェントを、制限なしで） */
  readonly profiles?: readonly AgentProfile[];
  readonly dirs?: readonly string[];
  readonly sandbox?: boolean;
  /** 使わないまま、この時間が過ぎたら閉じる */
  readonly idleMs?: number;
}

export interface AgentRunner {
  view(): AgentView;
  /** エージェントを選ぶ（null でやめる）。選べなければ理由 */
  select(id: AgentId | null): string | null;
  /** 選べるモデル・考える深さを読む（エージェントを起こして会話を始める。案件の内容は送らない）。読めなければ、理由を view の error に */
  loadSettings(): Promise<void>;
  /** モデル・考える深さを選ぶ。選べなければ理由 */
  selectSetting(kind: AgentSettingKind, id: string): Promise<string | null>;
  /** ronten の道具が呼ばれた（tools.ts の watch） */
  watch(name: string, said: ToolSaid | null): (result: Result<string, string>) => void;
  /** 頼む。選んでいない・ターミナルの AI が画面を待っているときは、何もしない（そちらが受け取る） */
  poke(kind: TurnKind): void;
  /** いまの頼みを止める */
  stop(): void;
  /** 許可の答え。もう聞いていないものなら false */
  answer(request: number, allow: boolean): boolean;
  /** 会話を忘れる（クリア）：次は新しい会話から */
  forget(): void;
  close(): void;
}

const IDLE_MS = 10 * 60 * 1000;
const START_MS = 30_000;
const AUTH_REQUIRED = -32000;

interface Session {
  readonly connection: AcpConnection;
  readonly id: string;
  /** 始めたときの応答（モード・設定項目の一覧） */
  readonly opened: unknown;
  /** まだ何も頼んでいない（決まりの文を添える） */
  fresh: boolean;
}

const get = (o: unknown, ...keys: string[]): unknown =>
  keys.reduce<unknown>(
    (v, k) => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[k] : undefined),
    o,
  );
const list = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);

/** 動かせなかった理由（command は、直すためにターミナルで打つもの） */
class AgentProblem extends Error {
  constructor(
    message: string,
    readonly command: string | null = null,
  ) {
    super(message);
  }
}

type Chosen = Readonly<Record<AgentSettingKind, AgentOption | null>>;
const UNCHOSEN: Chosen = { model: null, effort: null };
const KIND_LABELS: Readonly<Record<AgentSettingKind, string>> = { model: 'モデル', effort: '考える深さ' };

export function createAgentRunner(opts: AgentRunnerOptions): AgentRunner {
  const { clock } = opts;
  const root = fs.realpathSync(opts.root);
  const profiles = opts.profiles ?? AGENT_PROFILES;
  const sandbox = opts.sandbox ?? canSandbox;
  const dirs = opts.dirs ?? searchDirs();
  const inProject = isProjectFile(root);
  const isReadable = (file: string): boolean => {
    const abs = path.resolve(root, file);
    const folder = fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory() === true;
    const rel = path.relative(root, folder ? fs.realpathSync(abs) : abs);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
    // フォルダの中を探すと `.ronten/` の合言葉にも届きうる：OS の制限（読めない）があるときだけ
    if (folder) return sandbox && rel.split(path.sep)[0] !== RONTEN_DIR;
    return inProject(rel.split(path.sep).join('/'));
  };

  const saved = readAgentChoice(root);
  let selected = saved?.agent ?? null;
  /** 人の選んだもの（null は、エージェントの設定のまま） */
  let chosen: Chosen = { model: saved?.model ?? null, effort: saved?.effort ?? null };
  /** 選べるもの（起こすまでは分からない。閉じても、選び直すまで覚えておく） */
  let settings: AgentSettings | null = null;
  let session: Session | null = null;
  /** 起こしている途中（一覧を読む間に頼まれても、2 つ起こさない） */
  let opening: Promise<Session> | null = null;
  /** 閉じた回数（起こしている間に閉じたものを、使わない） */
  let closings = 0;
  let busy = false;
  /** 動いている間に来た頼み */
  let next: TurnKind | null = null;
  let stopping = false;
  /** いまの頼みが終わったら、会話を忘れる */
  let forgetting = false;
  let since: string | null = null;
  let issues: readonly string[] = [];
  let until: string | null = null;
  let log: ActivityLog = createActivityLog();
  let calls = new Map<string, ToolCall>();
  let request: (NonNullable<AgentView['request']> & { readonly settle: (allow: boolean | null) => void }) | null = null;
  let requests = 0;
  let error: AgentView['error'] = null;
  let idle: NodeJS.Timeout | undefined;

  function clearLog(): void {
    log = createActivityLog();
    since = null;
    until = null;
  }
  const profileOf = (id: AgentId | null) => profiles.find((p) => p.id === id);

  function disconnect(): void {
    closings++;
    opening = null;
    clearTimeout(idle);
    request?.settle(null);
    session?.connection.close();
    session = null;
  }

  // ---------- 相手からの知らせ・確認 ----------

  function noteCall(raw: unknown): ToolCall | null {
    const call = readToolCall(raw, (id) => calls.get(id));
    if (call === null) return null;
    calls.set(call.id, call);
    if (call.kind !== 'think') log.tool(call, profileOf(selected)?.isRonten(call) === true);
    return call;
  }

  function onNotify(method: string, params: unknown): void {
    if (method !== 'session/update' || !busy || get(params, 'sessionId') !== session?.id) return;
    const update = get(params, 'update');
    const kind = get(update, 'sessionUpdate');
    if (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk') {
      const chunk = get(update, 'content', 'text');
      if (typeof chunk === 'string') log.say(kind === 'agent_message_chunk' ? 'text' : 'thought', chunk);
    } else if (kind === 'tool_call' || kind === 'tool_call_update') noteCall(update);
  }

  async function onRequest(method: string, params: unknown): Promise<unknown> {
    if (method !== 'session/request_permission') return undefined;
    const call = noteCall(get(params, 'toolCall'));
    const options = get(params, 'options');
    const profile = profileOf(selected);
    if (call === null || !profile || !busy || stopping) return { outcome: { outcome: 'cancelled' } };
    const verdict = decide(call, { isRonten: profile.isRonten, isReadable });
    if (verdict !== 'ask') return outcomeOf(verdict === 'allow', options);
    // 前の確認が残っていれば、答えが出るまで待つ（同時に 2 つ聞かない）
    while (request) await new Promise((r) => setTimeout(r, 100));
    if (stopping || !busy) return { outcome: { outcome: 'cancelled' } };
    const allow = await new Promise<boolean | null>((resolve) => {
      request = {
        id: ++requests,
        ...requestText(call),
        settle: (a) => {
          request = null;
          resolve(a);
        },
      };
    });
    return allow === null ? { outcome: { outcome: 'cancelled' } } : outcomeOf(allow, options);
  }

  // ---------- 会話を始める ----------

  const keep = (agent: AgentId, id: string | null): void => writeAgentChoice(root, { agent, session: id, ...chosen });

  async function ensure(profile: AgentProfile): Promise<Session> {
    if (session?.connection.alive) return session;
    session = null;
    if (opening) return opening;
    const mine = connect(profile);
    opening = mine;
    try {
      session = await mine;
      return session;
    } finally {
      if (opening === mine) opening = null;
    }
  }

  /** 設定を 1 つ替える（いまの値と同じなら、何もしない） */
  async function change(
    connection: AcpConnection,
    id: string,
    kind: AgentSettingKind,
    next: AgentOption,
  ): Promise<void> {
    const setting = settings?.[kind];
    if (setting?.current === next.id) return;
    if (!setting) throw new AcpRemote(0, `${KIND_LABELS[kind]}を選べません`);
    const params = { sessionId: id, configId: setting.configId, value: next.id };
    settings = readSettings(await connection.request('session/set_config_option', params, START_MS)) ?? settings;
  }

  /** 起こしたとき、前に選んだモデル・深さにする。もう使えないものを、黙って別のもので進めない（選びを消して、止める） */
  async function restoreChosen(connection: AcpConnection, id: string, profile: AgentProfile): Promise<void> {
    for (const kind of AGENT_SETTING_KINDS) {
      const want = chosen[kind];
      if (want === null) continue;
      try {
        await change(connection, id, kind, want);
      } catch (e) {
        if (!(e instanceof AcpRemote)) throw e;
        chosen = { ...chosen, [kind]: null };
        keep(profile.id, id);
        const label = KIND_LABELS[kind];
        throw new AgentProblem(
          `前に選んだ${label}（${want.name}）にできませんでした（${e.message}）。もう一度頼むと、エージェントの設定の${label}で動きます`,
        );
      }
    }
  }

  async function connect(profile: AgentProfile): Promise<Session> {
    const located = locateAgent(profile, dirs, sandbox);
    if (!located.ok) throw new AgentProblem(located.why, located.install);
    const closed = closings;
    const before = readAgentChoice(root)?.session ?? null;
    const bridge = profile.bridge?.(before, opts.mcp);
    const argv = [located.file, ...profile.args, ...(bridge?.args ?? [])];
    const connection = connectAcp(
      {
        argv: sandbox ? sandboxed(argv, profile, root) : argv,
        cwd: root,
        env: { ...located.env, ...bridge?.env },
        ...(bridge ? { dialect: bridge.dialect } : {}),
      },
      { onRequest, onNotify },
    );
    try {
      const init = await connection.request(
        'initialize',
        {
          protocolVersion: 1,
          // ファイル・端末はエージェントが自分で扱う（こちらは確認だけを受ける）
          clientCapabilities: {},
          clientInfo: { name: 'ronten', title: 'ronten', version: opts.version },
        },
        START_MS,
      );
      if (get(init, 'agentCapabilities', 'mcpCapabilities', 'http') !== true)
        throw new AgentProblem(
          `${profile.label} のこの版は、ronten の道具（HTTP の MCP）を使えません。新しくしてください`,
        );
      const params = {
        cwd: root,
        mcpServers: [
          {
            type: 'http',
            name: MCP_NAME,
            url: opts.mcp.url,
            headers: [{ name: 'authorization', value: `Bearer ${opts.mcp.token}` }],
          },
        ],
        ...(profile.meta ? { _meta: profile.meta } : {}),
      };
      const resumed = before === null ? null : await resume(connection, init, before, params);
      const opened = resumed ?? (await connection.request('session/new', params, START_MS));
      const id = resumed ? before : get(opened, 'sessionId');
      if (typeof id !== 'string') throw new AgentProblem(`${profile.label} が会話を始められませんでした`);
      settings = readSettings(opened) ?? settings;
      // モデルを替えるとモードが変わるものがあっても、確認を求めるモードで終わるように、モードは後
      await restoreChosen(connection, id, profile);
      await setMode(connection, id, opened, profile);
      if (closed !== closings) throw new AcpClosed('閉じました');
      keep(profile.id, id);
      return { connection, id, opened, fresh: resumed === null };
    } catch (e) {
      connection.close();
      throw e;
    } finally {
      bridge?.dispose();
    }
  }

  /** 前の会話の続きから。できなければ null（新しく始める） */
  async function resume(
    connection: AcpConnection,
    init: unknown,
    id: string,
    params: object,
  ): Promise<{ readonly [k: string]: unknown } | null> {
    const method =
      get(init, 'agentCapabilities', 'sessionCapabilities', 'resume') !== undefined
        ? 'session/resume'
        : get(init, 'agentCapabilities', 'loadSession') === true
          ? 'session/load'
          : null;
    if (method === null) return null;
    try {
      const r = await connection.request(method, { sessionId: id, ...params }, START_MS);
      return { ...(typeof r === 'object' ? r : {}) };
    } catch (e) {
      // 会話が残っていない（消した・古い）：新しく始める。ログインの切れ・接続の切れは、そのまま伝える
      if (e instanceof AcpRemote && e.code !== AUTH_REQUIRED) return null;
      throw e;
    }
  }

  /** 書く前に聞いてくるモードにする。できなければ動かさない（聞かずに書くモードのまま使わない） */
  async function setMode(connection: AcpConnection, id: string, opened: unknown, profile: AgentProfile): Promise<void> {
    const { mode } = profile;
    if (mode === null) return;
    const modes = list(get(opened, 'modes', 'availableModes')).map((m) => get(m, 'id'));
    const config = list(get(opened, 'configOptions')).find(
      (o) => get(o, 'category') === 'mode' || get(o, 'id') === 'mode',
    );
    const calls: readonly (readonly [string, object])[] = [
      ...(modes.includes(mode) || !config ? [['session/set_mode', { sessionId: id, modeId: mode }] as const] : []),
      ...(config
        ? [['session/set_config_option', { sessionId: id, configId: get(config, 'id'), value: mode }] as const]
        : []),
    ];
    for (const [method, params] of calls) {
      try {
        await connection.request(method, params, START_MS);
        return;
      } catch (e) {
        if (!(e instanceof AcpRemote)) throw e;
        // もう 1 つの形で試す
      }
    }
    throw new AgentProblem(`${profile.label} を、確認を求めるモード（${mode}）にできないので、動かしません`);
  }

  // ---------- 1 回の頼み ----------

  async function turn(profile: AgentProfile, kind: TurnKind): Promise<void> {
    const current = await ensure(profile);
    if (stopping) return;
    const pulled = await pullHumanRounds(root, clock);
    if (!pulled.ok) throw new AgentProblem(pulled.errors.join('／'));
    const now = clock.now();
    const data = readProject(root, now);
    if (!data.ok) throw new AgentProblem(data.errors.join('／'));
    const { state, config } = data.value;
    const materials = materialReader(root);
    const asks = openAsks(buildView(state, config, { mode: 'live', now, materials }));
    if (kind === 'ask' && asks.length === 0) return;
    const digest = pulled.value?.digest ?? buildDigest(state, config, { now, materials });
    const prompt = promptOf({ fresh: current.fresh, kind, digest, asks });
    current.fresh = false;
    const done = await current.connection.request('session/prompt', {
      sessionId: current.id,
      prompt: [{ type: 'text', text: prompt }],
    });
    if (stopping) return;
    const reason = get(done, 'stopReason');
    if (reason === 'refusal') throw new AgentProblem(`${profile.label} が答えを断りました`);
    if (reason === 'max_tokens' || reason === 'max_turn_requests')
      throw new AgentProblem(`${profile.label} が上限に達して途中で止まりました。「続けて」で続けられます`);
    await recordAnswer(asks, reason === 'end_turn' ? log.lastText : '');
  }

  /** 頼んだ問いに、AI が note で答えていなければ、最後の文を答えとして残す（答えが画面から消えないように） */
  async function recordAnswer(asks: readonly ViewMessage[], last: string): Promise<void> {
    const now = clock.now();
    const data = readProject(root, now);
    if (!data.ok) throw new AgentProblem(data.errors.join('／'));
    const asked = new Set(asks.map((m) => m.id));
    const open = openAsks(
      buildView(data.value.state, data.value.config, { mode: 'live', now, materials: materialReader(root) }),
    ).filter((m) => asked.has(m.id));
    if (open.length === 0) return;
    // 操作を断られると、何も言わずに終わるものがある（agy）
    if (last === '') throw new AgentProblem('問いに答えずに終わりました。もう一度頼むか、聞き方を変えてください');
    // 道具を 1 つも使わずに返した文は、案件を読んだ答えではない（アカウントの確認・利用の上限の知らせなど）
    if (!log.worked) throw new AgentProblem(`問いに答えずに終わりました：${last}`);
    const input = applyInputSchema.parse({ ops: open.map((m) => ({ op: 'note', replyTo: m.id, text: last })) });
    const r = await applyAi(root, input, clock);
    if (!r.ok) throw new AgentProblem(`答えを残せませんでした：${r.errors.join('／')}`);
  }

  function problemOf(e: unknown, profile: AgentProfile): AgentView['error'] {
    if (e instanceof AgentProblem) return { text: e.message, command: e.command };
    if (e instanceof AcpRemote)
      return e.code === AUTH_REQUIRED
        ? { text: `${profile.label} のログインが要ります（${e.message}）`, command: profile.login }
        : { text: `${profile.label}：${e.message}`, command: null };
    if (e instanceof AcpClosed || isFault(e)) return { text: `${profile.label}：${e.message}`, command: null };
    // 想定していない例外（ronten の不具合）：画面に出し、スタックはサーバーの標準エラーへ
    console.error('ronten agent:', e);
    return { text: `内部エラー：${e instanceof Error ? e.message : String(e)}`, command: null };
  }

  async function run(profile: AgentProfile, first: TurnKind): Promise<void> {
    busy = true;
    stopping = false;
    error = null;
    clearTimeout(idle);
    let kind: TurnKind | null = first;
    while (kind) {
      const current: TurnKind = kind;
      next = null;
      since = clock.now();
      until = null;
      log = createActivityLog();
      calls = new Map();
      const data = readProject(root, since);
      issues = data.ok ? buildView(data.value.state, data.value.config, { mode: 'live', now: since }).inbox.issues : [];
      try {
        await turn(profile, current);
      } catch (e) {
        // 止めたために閉じたものは、失敗ではない
        if (!stopping) error = problemOf(e, profile);
        disconnect();
      }
      if (forgetting) {
        forgetting = false;
        error = null;
        clearLog();
        disconnect();
        keep(profile.id, null);
      }
      // 止めたあとに来た頼みは、続けてする（止める前のものは stop が消してある）
      stopping = false;
      kind = error === null ? next : null;
    }
    busy = false;
    until = since === null ? null : clock.now();
    issues = [];
    closeLater();
  }

  function closeLater(): void {
    clearTimeout(idle);
    idle = setTimeout(disconnect, opts.idleMs ?? IDLE_MS);
    idle.unref();
  }

  const settingView = (kind: AgentSettingKind): AgentView['settings'][AgentSettingKind] => {
    const now = settings?.[kind];
    return {
      current: chosen[kind] ?? now?.choices.find((o) => o.id === now.current) ?? null,
      choices: settings ? [...(now?.choices ?? [])] : null,
    };
  };

  return {
    view() {
      const profile = profileOf(selected);
      return {
        agents: profiles.map((p) => {
          const located = locateAgent(p, dirs, sandbox);
          return {
            id: p.id,
            label: p.label,
            provider: p.provider,
            silent: p.silent ?? null,
            ready: located.ok,
            why: located.ok ? null : located.why,
            install: located.ok ? null : located.install,
          };
        }),
        selected: profile ? selected : null,
        settings: { model: settingView('model'), effort: settingView('effort') },
        status: !profile ? 'off' : request ? 'asking' : busy ? 'working' : error ? 'failed' : 'idle',
        since,
        until,
        issues: [...issues],
        log: [...log.entries],
        request: request ? { id: request.id, text: request.text, detail: request.detail } : null,
        error: busy ? null : error,
      };
    },
    select(id) {
      if (id === selected) return null;
      if (busy) return 'AI が動いています。止めてから替えてください';
      if (id !== null) {
        const profile = profileOf(id);
        if (!profile) return `${id} は使えません`;
        const located = locateAgent(profile, dirs, sandbox);
        if (!located.ok) return `${profile.label}：${located.why}`;
      }
      disconnect();
      error = null;
      selected = id;
      chosen = UNCHOSEN;
      settings = null;
      clearLog();
      if (id === null) writeAgentChoice(root, null);
      else keep(id, null);
      return null;
    },
    async loadSettings() {
      const profile = profileOf(selected);
      if (!profile || busy) return;
      const closed = closings;
      try {
        await ensure(profile);
        error = null;
        if (!busy) closeLater();
      } catch (e) {
        // 読んでいる間に閉じた（選び直した）ものは、失敗ではない
        if (closed === closings && !busy) error = problemOf(e, profile);
      }
    },
    async selectSetting(kind, id) {
      const profile = profileOf(selected);
      if (!profile) return 'エージェントを選んでいません';
      if (busy) return 'AI が動いています。止めてから替えてください';
      const next = settings?.[kind]?.choices.find((o) => o.id === id);
      if (!next) return `その${KIND_LABELS[kind]}は選べません`;
      try {
        const current = await ensure(profile);
        await change(current.connection, current.id, kind, next);
        let picked: Chosen = { ...chosen, [kind]: next };
        // モデルで段階が変わる：選んだ深さがあればかけ直し、無ければ、そのモデルの既定に
        const { effort } = picked;
        if (kind === 'model' && effort) {
          if (settings?.effort?.choices.some((o) => o.id === effort.id))
            await change(current.connection, current.id, 'effort', effort);
          else picked = { ...picked, effort: null };
        }
        await setMode(current.connection, current.id, current.opened, profile);
        chosen = picked;
        keep(profile.id, current.id);
        error = null;
        if (!busy) closeLater();
        return null;
      } catch (e) {
        // 途中まで変わった会話を使わない（次に頼んだとき、前の選びで起こし直す）
        disconnect();
        return `${next.name} にできませんでした：${problemOf(e, profile)?.text ?? ''}`;
      }
    },
    watch: (name, said) => (busy ? log.ronten(name, said) : () => {}),
    poke(kind) {
      const profile = profileOf(selected);
      if (!profile || aiWaiting(root)) return;
      if (busy) next = next === 'continue' ? next : kind;
      else void run(profile, kind);
    },
    stop() {
      if (!busy) return;
      stopping = true;
      next = null;
      request?.settle(null);
      if (session) {
        const { connection, id } = session;
        connection.notify('session/cancel', { sessionId: id });
        // 止める頼みに応えないものは、閉じて止める
        const timer = setTimeout(() => {
          if (stopping && busy) disconnect();
        }, 5000);
        timer.unref();
      }
    },
    answer(id, allow) {
      if (request?.id !== id) return false;
      request.settle(allow);
      return true;
    },
    forget() {
      const profile = profileOf(selected);
      if (!profile) return;
      if (busy) {
        forgetting = true;
        this.stop();
        return;
      }
      disconnect();
      clearLog();
      keep(profile.id, null);
    },
    close: disconnect,
  };
}
