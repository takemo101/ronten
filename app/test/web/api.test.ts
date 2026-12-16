// 画面のサーバーとの通信（api）の view：サーバーの応答の view を 1 回だけ確かめ、形が違えば最初の問題の場所を添えて失敗にする。内容はすべて作り物。
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createHttpApi } from '../../src/web/api';
import { I_NOTICE, sampleView } from './sample';

function respond(body: unknown): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })),
  );
}

describe('サーバーの応答の view', () => {
  afterEach(() => vi.unstubAllGlobals());

  test('state は応答の view、op は応答の view 欄を返す', async () => {
    const view = sampleView('live');
    respond(view);
    expect(await createHttpApi('live').state()).toEqual({ ok: true, view });
    respond({ ok: true, view });
    expect(await createHttpApi('live').op({ op: 'confirm_conclusion', issue: I_NOTICE })).toEqual({ ok: true, view });
  });

  test('view の形が違えば、最初の問題の場所を添えて失敗', async () => {
    const view = sampleView('live');
    respond({
      ...view,
      threads: [{ ...view.threads[0], messages: [{ ...view.threads[0]?.messages[0], kind: 'shout' }] }],
    });
    expect(await createHttpApi('live').state()).toEqual({
      ok: false,
      error: expect.stringContaining('サーバーの応答の形が違います（threads.0.messages.0.kind：'),
    });
    respond({ ok: true });
    expect(await createHttpApi('live').op({ op: 'confirm_conclusion', issue: I_NOTICE })).toEqual({
      ok: false,
      error: expect.stringContaining('サーバーの応答の形が違います（'),
    });
  });
});
