// ホスト型のアプリのテストの道具：メモリの保存先・偽の静的アセット・進められる時計・要求の組み立て・写しの見本。内容はすべて作り物。
import { createHostApp, type HostApp } from '../../src/host/app';
import type { HostAssets } from '../../src/host/deps';
import {
  type AccessKeys,
  type Clock,
  type HostAuthVars,
  type HostCore,
  type HostStore,
  hostAuthSetting,
  hostCore,
  InMemoryHostStore,
  type PublishBody,
  type RandomSource,
  STATE_VERSION,
  type State,
  sha256Hex,
} from '../../src/shared';
import { ai, memoryCtx, NOW, seeded, testConfig } from '../shared/support';

export const ORIGIN = 'https://ronten.test';
export const USER = '佐藤';
export const PASSWORD = 'pass 日本語';
export const basic = (user: string, password: string): string =>
  `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;
export const AUTH = basic(USER, PASSWORD);
/** 2 人目は sha256= の形で書く */
export const USERS = `# 社内\n${USER}:${PASSWORD}\n鈴木:sha256=${sha256Hex('suzuki-pass')}\n`;

export const TEMPLATE =
  '<!doctype html><title>__TITLE__</title><script type="application/json" id="ronten-boot">__BOOT_JSON__</script>';
const ASSETS: Readonly<Record<string, string>> = { 'app.html': TEMPLATE, 'assets/mermaid-abc.js': 'export {};' };
export const fakeAssets: HostAssets = {
  async get(name) {
    const text = ASSETS[name];
    return text === undefined ? undefined : new Response(text);
  },
};

export interface MovableClock extends Clock {
  set(next: string): void;
  advance(ms: number): void;
}

/** 進められる時計 */
export function movableClock(iso = NOW): MovableClock {
  let now = iso;
  return {
    now: () => now,
    set(next: string) {
      now = next;
    },
    advance(ms: number) {
      now = new Date(Date.parse(now) + ms).toISOString();
    },
  };
}

/** 決まった列の乱数（呼ぶたびに違う値） */
export function seededRandom(seed = 1): RandomSource {
  let x = seed >>> 0;
  return {
    bytes(length) {
      const out = new Uint8Array(length);
      for (let i = 0; i < length; i++) {
        x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
        out[i] = x >>> 24;
      }
      return out;
    },
  };
}

export interface Harness {
  readonly app: HostApp;
  readonly core: HostCore;
  readonly clock: MovableClock;
  call(path: string, init?: CallInit): Promise<Response>;
}

export interface CallInit {
  method?: string;
  json?: unknown;
  /** 既定は AUTH。null で付けない */
  authorization?: string | null;
  headers?: Record<string, string>;
  /** `/api/` の書き込みに付ける X-Requested-With（既定は付ける） */
  csrf?: boolean;
  ip?: string;
}

export function makeHarness(
  opts: { store?: HostStore; auth?: HostAuthVars; accessKeys?: AccessKeys; assets?: HostAssets } = {},
): Harness {
  const clock = movableClock();
  const core = hostCore(opts.store ?? new InMemoryHostStore(), clock, seededRandom());
  const app = createHostApp({
    core,
    assets: opts.assets ?? fakeAssets,
    auth: hostAuthSetting(opts.auth ?? { users: USERS }),
    ...(opts.accessKeys ? { accessKeys: opts.accessKeys } : {}),
    version: '9.9.9',
    clientIp: (req) => req.headers.get('x-test-ip') ?? 'unknown',
  });
  return {
    app,
    core,
    clock,
    call(path, init = {}) {
      const method = init.method ?? (init.json === undefined ? 'GET' : 'POST');
      const headers: Record<string, string> = { 'x-test-ip': init.ip ?? '192.0.2.1', ...init.headers };
      const authorization = init.authorization === undefined ? AUTH : init.authorization;
      if (authorization !== null) headers.authorization = authorization;
      if (init.json !== undefined) headers['content-type'] = 'application/json';
      if (method !== 'GET' && (init.csrf ?? true)) headers['x-requested-with'] = 'ronten';
      return Promise.resolve(
        app.request(`${ORIGIN}${path}`, {
          method,
          headers,
          ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
        }),
      );
    },
  };
}

export const MATERIAL_TEXT = '# 見積の条件\n\n- 予約の通知はメールだけ\n- SMS は次期\n';

/** 見本の手元の状態：論点 I-001・スレッド S-001・発言 M-0001・決定の案 D-0001・資料 A-001（本文のハッシュは sha256） */
export function localState(): State {
  return ai(
    seeded(),
    [
      {
        op: 'add_material',
        title: '見積の条件',
        issues: ['I-001'],
        from: { path: 'docs/見積の条件.md' },
        text: MATERIAL_TEXT,
      },
      {
        op: 'propose_decision',
        thread: 'S-001',
        message: 'M-0001',
        quote: '予約の連絡はメールで送ってください',
        text: '予約の連絡はメールで送る',
        agreed: ['山田'],
      },
    ],
    { ...memoryCtx({ 'docs/見積の条件.md': ['# 見積の条件'] }), hash: sha256Hex },
  );
}

export const publishBody = (
  through = 0,
  state: State = localState(),
  conversationBasis: PublishBody['conversationBasis'] = {},
): PublishBody => ({
  through,
  version: STATE_VERSION,
  state,
  config: testConfig(),
  conversationBasis,
  materials: { 'A-001': MATERIAL_TEXT },
});
