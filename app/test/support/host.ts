// ホスト型のテストの道具：資料と論点・スレッドのある一時プロジェクトと、/api/host/* を真似る作り物のホスト（fetch）。
// 作り物のホストも、写しへの人の op の適用と「新しくできた ID」は本物と同じ shared の関数で作る。
import {
  applyAiInput,
  applyHumanOp,
  applyInputSchema,
  createdIds,
  fail,
  type HostOpEntry,
  type HumanOp,
  humanOpSchema,
  type State,
  stateSchema,
} from '../../src/shared';
import { applyAi, scanProject } from '../../src/store/project';
import { fixedClock, makeProject } from './project';

const QA = [
  '# 見本の QA 表',
  '',
  'No.1 予約の連絡はメールで送りますか。',
  '回答：電話の連絡も残してください。',
  '',
].join('\n');

/** 論点 I-001・スレッド S-001（相手 P-002）のあるプロジェクト */
export async function seededProject() {
  const root = makeProject({ 'docs/qa.md': QA });
  const clock = fixedClock();
  const scanned = await scanProject(root, clock);
  if (!scanned.ok) throw new Error(scanned.errors.join('\n'));
  const applied = await applyAi(
    root,
    applyInputSchema.parse({
      ops: [
        { op: 'add_person', ref: 'k', name: '山本', org: '見本市', role: '係長', side: 'client', decider: true },
        { op: 'add_issue', ref: 'a', title: '予約の連絡手段', chapter: '予約' },
        {
          op: 'ingest',
          thread: {
            key: 'qa:1',
            issue: '@a',
            channel: 'qa',
            label: 'No.1',
            about: '予約の連絡',
            with: ['@k'],
            path: 'docs/qa.md',
          },
          messages: [
            { key: 'q1', by: '私', text: '予約の連絡はメールで送りますか。' },
            { key: 'a1', by: '山本', text: '電話の連絡も残してください。' },
          ],
        },
      ],
    }),
    clock,
  );
  if (!applied.ok) throw new Error(applied.errors.join('\n'));
  return { root, clock };
}

export const BASIC_ENV: Readonly<Record<string, string>> = {
  RONTEN_HOST_USER: 'sato',
  RONTEN_HOST_PASSWORD: 'pass-1234',
};
const BASIC_HEADER = `Basic ${Buffer.from('sato:pass-1234').toString('base64')}`;

interface Published {
  readonly through: number;
  readonly state: State;
  readonly materials: Readonly<Record<string, string>>;
}

/** /api/host/* を真似る作り物のホスト（Basic の sato だけが入れる） */
export function fakeHost(version: number) {
  let copy: State | null = null;
  let seq = 0;
  let acked = 0;
  const ops: HostOpEntry[] = [];
  const published: Published[] = [];
  const keys: { id: string; name: string; scope: string; expiresAt: string | null }[] = [];
  /** publish を受ける前に一度だけ呼ぶ（その間に画面で op が増えた、を作る） */
  let beforePublish: (() => void) | null = null;
  /** true のあいだ、DELETE /api/host/keys/:id は 500 を返す（キーを消せない、を作る） */
  let deleteFails = false;

  /** 写しに人の op を適用して列に積む（画面の POST /api/op と同じ） */
  const hostOp = (raw: unknown, by: string, at = '2026-04-02T10:00:00.000Z'): void => {
    if (copy === null) throw new Error('まだ写しがありません');
    const op: HumanOp = humanOpSchema.parse(raw);
    const r = applyHumanOp(copy, op, { now: at, hash: (t) => `h:${t.length}` }, by);
    if (!r.ok) throw new Error(r.errors.join('\n'));
    ops.push({ seq: ++seq, at, by, kind: 'human', op, created: createdIds(copy, r.value.state) });
    copy = r.value.state;
  };

  /** 写しに AI の op の列を適用して列に積む（MCP の ronten_apply と同じ。資料のファイルは照合しない） */
  const aiOp = (raw: unknown, by: string, at = '2026-04-02T11:00:00.000Z'): void => {
    if (copy === null) throw new Error('まだ写しがありません');
    const input = applyInputSchema.parse(raw);
    const r = applyAiInput(copy, input, {
      now: at,
      hash: (t) => `h:${t.length}`,
      resolveEvidence: () => fail('照合しない'),
      currentHash: () => null,
      isFile: () => false,
      materialBody: () => null,
    });
    if (!r.ok) throw new Error(r.errors.join('\n'));
    ops.push({ seq: ++seq, at, by, kind: 'ai', input, created: createdIds(copy, r.value.state) });
    copy = r.value.state;
  };

  /** 一覧の 1 行（期限切れは、作り物の今 2026-04-01T09:00Z で決める） */
  const shownKey = (key: (typeof keys)[number]) => ({
    ...key,
    prefix: 'rtk_abcdef',
    createdAt: 'x',
    lastUsedAt: null,
    status: key.expiresAt !== null && key.expiresAt <= '2026-04-01T09:00:00.000Z' ? 'expired' : 'active',
  });

  const json = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  const fetchFn: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    if (headers.get('authorization') !== BASIC_HEADER) return json(401, { ok: false, errors: ['認証が要ります'] });
    const method = init?.method ?? 'GET';
    if (method !== 'GET' && headers.get('x-requested-with') !== 'ronten')
      return json(403, { ok: false, errors: ['X-Requested-With'] });
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    const pending = ops.filter((o) => o.seq > acked).length;
    switch (`${method} ${url.pathname}`) {
      case 'GET /api/host/status':
        return json(200, { version, publishedAt: published.length ? 'x' : null, revision: published.length, pending });
      case 'GET /api/host/ops': {
        const after = Number(url.searchParams.get('after'));
        return json(200, { ops: ops.filter((o) => o.seq > after) });
      }
      case 'POST /api/host/ack':
        acked = Math.max(acked, Number(body.through));
        return json(200, { ok: true, pending: ops.filter((o) => o.seq > acked).length });
      case 'POST /api/host/publish': {
        const hook = beforePublish;
        beforePublish = null;
        hook?.();
        if (body.version !== version)
          return json(409, { ok: false, kind: 'version', errors: [`ホストの状態の版は ${version}`] });
        const through = Number(body.through);
        if (ops.some((o) => o.seq > through))
          return json(409, { ok: false, kind: 'pending', errors: ['まだ取り込んでいない op があります'] });
        copy = stateSchema.parse(body.state);
        published.push({ through, state: copy, materials: body.materials as Record<string, string> });
        return json(200, { ok: true, revision: published.length, publishedAt: '2026-04-01T09:00:00.000Z' });
      }
      case 'POST /api/host/keys': {
        const key = {
          id: `K-${keys.length + 1}`,
          name: String(body.name),
          scope: String(body.scope),
          expiresAt: typeof body.expiresAt === 'string' ? body.expiresAt : null,
        };
        keys.push(key);
        return json(200, { ok: true, key: shownKey(key), secret: 'rtk_SECRET-VALUE-0123456789' });
      }
      case 'GET /api/host/keys':
        return json(200, { keys: keys.map(shownKey) });
      default: {
        const id = method === 'DELETE' ? /^\/api\/host\/keys\/([^/]+)$/.exec(url.pathname)?.[1] : undefined;
        if (id !== undefined) {
          if (deleteFails) return json(500, { ok: false, errors: ['キーの表に書けません'] });
          const at = keys.findIndex((k) => k.id === decodeURIComponent(id));
          if (at < 0) return json(404, { ok: false, errors: ['キーがありません'] });
          keys.splice(at, 1);
          return json(200, { ok: true });
        }
        return json(404, { ok: false, errors: ['経路がありません'] });
      }
    }
  };

  return {
    fetch: fetchFn,
    hostOp,
    aiOp,
    keys,
    published,
    ops,
    get acked() {
      return acked;
    },
    onNextPublish(fn: () => void) {
      beforePublish = fn;
    },
    failDeletes(fails: boolean) {
      deleteFails = fails;
    },
  };
}
