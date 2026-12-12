// @vitest-environment jsdom
// MCP のシート（host だけ。ヘッダの「共有」から開く）：API キーの一覧（期限・期限切れ・最後に使った日）・足す（期限の選び方ごとの
// expiresAt・権限）・作った秘密は 1 回だけ（閉じたら DOM・localStorage・URL・設定の例のどこにも残らない）・削除（確かめてから）・
// 50 個まで・エージェントを選ぶと、このホストの URL 入りの設定の例が出てコピーできる。live・static には出ない。
import { cleanup, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostKey } from '../../src/shared/host/wire';
import type { View } from '../../src/shared/model';
import { MCP_AGENTS, MCP_ENV } from '../../src/web/mcpSetup';
import { sampleView } from './sample';
import { fakeServer, installBrowserFakes, renderApp } from './support';

const NOW = new Date('2026-12-13T01:00:00.000Z');
const DAY = 86_400_000;
const SECRET = `rtk_${'S3cr3t-'.repeat(6)}x`;

beforeEach(() => {
  installBrowserFakes();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function key(over: Partial<HostKey> & Pick<HostKey, 'id' | 'name'>): HostKey {
  return {
    prefix: 'rtk_AbCdEf',
    scope: 'read',
    createdAt: '2026-12-01T00:00:00.000Z',
    expiresAt: null,
    lastUsedAt: null,
    status: 'active',
    ...over,
  };
}

/** /api/host/keys を真似る（受けた本文と頭を残す） */
function fakeKeysHost(initial: readonly HostKey[] = []) {
  const keys = [...initial];
  const posted: { name: string; scope: string; expiresAt: string | null }[] = [];
  const calls: { method: string; url: string; headers: HeadersInit | undefined }[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ method, url, headers: init?.headers });
    if (method === 'GET' && url === '/api/host/keys') return json(200, { keys });
    if (method === 'POST' && url === '/api/host/keys') {
      const body = JSON.parse(String(init?.body)) as (typeof posted)[number];
      posted.push(body);
      const made = key({ id: `key_${String(posted.length).padStart(32, '0')}`, ...body, scope: body.scope as never });
      keys.push(made);
      return json(200, { ok: true, key: made, secret: SECRET });
    }
    const id = /^\/api\/host\/keys\/(.+)$/u.exec(url)?.[1];
    if (method === 'DELETE' && id !== undefined) {
      const at = keys.findIndex((k) => k.id === id);
      if (at < 0) return json(404, { ok: false, errors: ['見つかりません'] });
      keys.splice(at, 1);
      return json(200, { ok: true });
    }
    return json(404, { ok: false, errors: ['経路がありません'] });
  });
  vi.stubGlobal('fetch', fetch);
  return { keys, posted, calls };
}

function hostView(): View {
  return { ...sampleView('host'), host: { publishedAt: '2026-12-12T01:00:00.000Z', user: 'tanaka', pending: 0 } };
}

async function openMcp(user: UserEvent) {
  const view = hostView();
  renderApp({ view, server: fakeServer(view) });
  await user.click(screen.getByRole('button', { name: /^共有の写し/u }));
  await user.click(screen.getByRole('button', { name: 'MCP の API キー・接続の設定' }));
  return screen.getByRole('dialog', { name: 'MCP（AI のエージェントをつなぐ）' });
}

const keysRegion = () => screen.getByRole('region', { name: 'API キー' });

describe('MCP のシート：出る画面', () => {
  it('host だけ：「共有」の重ね表示から開く。live・static には入口が無い', async () => {
    const user = userEvent.setup();
    fakeKeysHost();
    const sheet = await openMcp(user);
    expect(sheet).toHaveTextContent(`${location.origin}/mcp`);
    expect(await within(sheet).findByText(/まだ API キーはありません/u)).toBeInTheDocument();
    for (const mode of ['live', 'static'] as const) {
      cleanup();
      const view = sampleView(mode);
      renderApp({ view, server: fakeServer(view) });
      expect(screen.queryByRole('button', { name: /^共有の写し/u })).toBeNull();
      expect(document.body.textContent).not.toContain('MCP');
    }
  });
});

describe('MCP のシート：API キー', () => {
  it('一覧：権限・期限（無期限・あと何日・期限切れ）・最後に使った日・作った日', async () => {
    const user = userEvent.setup();
    fakeKeysHost([
      key({ id: 'key_a', name: '無期限のキー', lastUsedAt: '2026-12-13T00:30:00.000Z' }),
      key({
        id: 'key_b',
        name: '10 日のキー',
        scope: 'write',
        expiresAt: new Date(NOW.getTime() + 10 * DAY).toISOString(),
      }),
      key({ id: 'key_c', name: '切れたキー', expiresAt: '2026-12-01T00:00:00.000Z', status: 'expired' }),
      // 一覧を受けたあとで切れた（ホストの status は active のまま）
      key({ id: 'key_d', name: 'さっき切れたキー', expiresAt: new Date(NOW.getTime() - 1000).toISOString() }),
    ]);
    await openMcp(user);
    const row = async (name: string) => (await within(keysRegion()).findByText(name)).closest('li') as HTMLElement;
    expect(await row('無期限のキー')).toHaveTextContent('読むだけ');
    expect(await row('無期限のキー')).toHaveTextContent('期限：無期限');
    expect(await row('無期限のキー')).toHaveTextContent(/最後に使った：今日 \d\d:\d\d/u);
    expect(await row('10 日のキー')).toHaveTextContent('書ける');
    expect(await row('10 日のキー')).toHaveTextContent('期限：あと 10 日');
    expect(await row('10 日のキー')).toHaveTextContent('最後に使った：まだ');
    for (const name of ['切れたキー', 'さっき切れたキー']) {
      const r = await row(name);
      expect(r).toHaveAttribute('data-expired', 'true');
      expect(r).toHaveTextContent(/期限：期限切れ（/u);
    }
    expect(within(keysRegion()).getByText(/^4/u)).toHaveTextContent('4 / 50');
  });

  it('足す：期限の選び方ごとに expiresAt（7・30・90（既定）・365 日・無期限・選んだ日の終わり）と権限を送る', async () => {
    const user = userEvent.setup();
    const host = fakeKeysHost();
    await openMcp(user);
    const choices = [
      ['7 日', new Date(NOW.getTime() + 7 * DAY).toISOString()],
      ['30 日', new Date(NOW.getTime() + 30 * DAY).toISOString()],
      [null, new Date(NOW.getTime() + 90 * DAY).toISOString()],
      ['1 年', new Date(NOW.getTime() + 365 * DAY).toISOString()],
      ['無期限', null],
      ['日付を選ぶ', new Date(2027, 0, 31, 23, 59, 59, 999).toISOString()],
    ] as const;
    for (const [i, [label, expiresAt]] of choices.entries()) {
      await user.click(await within(keysRegion()).findByRole('button', { name: 'キーを足す' }));
      const form = screen.getByRole('form', { name: 'API キーを足す' });
      await user.type(within(form).getByRole('textbox', { name: /^名前/u }), `キー${i}`);
      if (i === 0) await user.click(within(form).getByRole('radio', { name: '書ける' }));
      if (label !== null) await user.click(within(form).getByRole('radio', { name: label }));
      if (label === '日付を選ぶ') {
        await user.click(within(form).getByRole('button', { name: '作る' }));
        expect(within(form).getByRole('alert')).toHaveTextContent('期限の日付を選んでください');
        const date = within(form).getByLabelText(/期限の日/u);
        await user.type(date, '2027-01-31');
      }
      if (label === '無期限') expect(form).toHaveTextContent('期限はありません');
      await user.click(within(form).getByRole('button', { name: '作る' }));
      expect(host.posted.at(-1)).toEqual({ name: `キー${i}`, scope: i === 0 ? 'write' : 'read', expiresAt });
      await user.click(within(keysRegion()).getByRole('button', { name: '閉じる' }));
    }
    expect(host.posted).toHaveLength(choices.length);
    expect(host.calls.filter((c) => c.method === 'POST').map((c) => c.headers)).toEqual(
      choices.map(() => ({ 'content-type': 'application/json', 'x-requested-with': 'ronten' })),
    );
    // 名前が空なら送らない
    await user.click(within(keysRegion()).getByRole('button', { name: 'キーを足す' }));
    await user.click(screen.getByRole('button', { name: '作る' }));
    expect(screen.getByRole('alert')).toHaveTextContent('名前を書いてください');
    expect(host.posted).toHaveLength(choices.length);
  });

  it('作った秘密は 1 回だけ：コピーでき、閉じたら DOM・localStorage・URL・設定の例のどこにも残らない', async () => {
    const user = userEvent.setup();
    fakeKeysHost();
    const sheet = await openMcp(user);
    await user.click(await within(keysRegion()).findByRole('button', { name: 'キーを足す' }));
    await user.type(screen.getByRole('textbox', { name: /^名前/u }), 'Claude Code');
    await user.click(screen.getByRole('button', { name: '作る' }));
    const issued = screen.getByRole('region', { name: '作ったキー' });
    expect(issued).toHaveTextContent(SECRET);
    expect(issued).toHaveTextContent('二度と表示できません');
    // 秘密を見せている間は「キーを足す」を出さない（主ボタンは 1 つ）
    expect(within(keysRegion()).queryByRole('button', { name: 'キーを足す' })).toBeNull();
    await user.click(within(issued).getByRole('button', { name: 'キーをコピー' }));
    expect(await navigator.clipboard.readText()).toBe(SECRET);
    // 設定の例には入れない
    expect(within(sheet).getByRole('region', { name: 'エージェントにつなぐ' })).not.toHaveTextContent(SECRET);
    expect(within(keysRegion()).getByText('Claude Code')).toBeInTheDocument();

    await user.click(within(issued).getByRole('button', { name: '閉じる' }));
    expect(document.body.textContent).not.toContain(SECRET);
    // シートを閉じて開き直しても出ない
    await user.click(within(sheet).getByRole('button', { name: '閉じる' }));
    await user.click(screen.getByRole('button', { name: /^共有の写し/u }));
    await user.click(screen.getByRole('button', { name: 'MCP の API キー・接続の設定' }));
    expect(await within(keysRegion()).findByText('Claude Code')).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(JSON.stringify({ ...localStorage })).not.toContain(SECRET);
    expect(location.href).not.toContain(SECRET);
  });

  it('削除：確かめてから DELETE。やめれば消さない。消すとすぐ使えないと書く', async () => {
    const user = userEvent.setup();
    const host = fakeKeysHost([key({ id: 'key_a', name: '古いキー' }), key({ id: 'key_b', name: '残すキー' })]);
    await openMcp(user);
    await user.click(await within(keysRegion()).findByRole('button', { name: '「古いキー」を削除' }));
    expect(keysRegion()).toHaveTextContent('すぐ使えなくなり');
    await user.click(within(keysRegion()).getByRole('button', { name: 'やめる' }));
    expect(host.calls.some((c) => c.method === 'DELETE')).toBe(false);
    await user.click(within(keysRegion()).getByRole('button', { name: '「古いキー」を削除' }));
    await user.click(within(keysRegion()).getByRole('button', { name: '削除する' }));
    expect(host.calls.find((c) => c.method === 'DELETE')).toEqual({
      method: 'DELETE',
      url: '/api/host/keys/key_a',
      headers: { 'content-type': 'application/json', 'x-requested-with': 'ronten' },
    });
    expect(within(keysRegion()).queryByText('古いキー')).toBeNull();
    expect(within(keysRegion()).getByText('残すキー')).toBeInTheDocument();
  });

  it('50 個まで：あれば「キーを足す」を押せず、消してから足すよう書く', async () => {
    const user = userEvent.setup();
    fakeKeysHost(Array.from({ length: 50 }, (_, i) => key({ id: `key_${i}`, name: `キー${i}` })));
    await openMcp(user);
    await within(keysRegion()).findByText('キー49');
    expect(within(keysRegion()).getByRole('button', { name: 'キーを足す' })).toBeDisabled();
    expect(keysRegion()).toHaveTextContent('使わないキーを削除してから');
  });
});

describe('MCP のシート：エージェントにつなぐ', () => {
  it('選ぶと、このホストの URL 入りの手順が出てコピーできる。キーの値は入れない。確かめたのは omp だけ', async () => {
    const user = userEvent.setup();
    fakeKeysHost();
    const sheet = await openMcp(user);
    const setup = within(sheet).getByRole('region', { name: 'エージェントにつなぐ' });
    const url = `${location.origin}/mcp`;
    for (const agent of MCP_AGENTS) {
      await user.click(within(setup).getByRole('button', { name: agent.label }));
      expect(within(setup).getByRole('button', { name: agent.label })).toHaveAttribute('aria-pressed', 'true');
      const steps = within(setup).getByRole('region', { name: `${agent.name} の設定` });
      expect(steps).toHaveTextContent(url);
      expect(steps).toHaveTextContent(agent.checked.verified ? '確かめた' : '未確認');
      expect(steps).not.toHaveTextContent('rtk_');
      expect(steps).toHaveTextContent(agent.env ? `read -rs ${MCP_ENV}` : '<キー>');
    }
    expect(MCP_AGENTS.filter((a) => a.checked.verified).map((a) => a.id)).toEqual(['omp']);

    await user.click(within(setup).getByRole('button', { name: 'Codex' }));
    await user.click(within(setup).getByRole('button', { name: 'Codex：「追加のコマンド」をコピー' }));
    expect(await navigator.clipboard.readText()).toBe(
      `codex mcp add ronten --url ${url} --bearer-token-env-var ${MCP_ENV}`,
    );
    await user.click(within(setup).getByRole('button', { name: 'Claude Code' }));
    await user.click(within(setup).getByRole('button', { name: 'Claude Code：「設定ファイルの例」をコピー' }));
    expect(JSON.parse(await navigator.clipboard.readText())).toEqual({
      mcpServers: { ronten: { type: 'http', url, headers: { Authorization: `Bearer \${${MCP_ENV}}` } } },
    });
    // 使えるツールと、人が決める op は無いこと
    const tools = within(sheet).getByRole('region', { name: '使えるツール' });
    expect(tools).toHaveTextContent('ronten_apply');
    expect(tools).toHaveTextContent('人が決める操作は MCP にはありません');
  });
});
