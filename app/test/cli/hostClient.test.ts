// HostClient の失敗の分け方：通信の失敗・読めない応答は {ok:false} に、直列化できない本文は例外のまま（内部エラーへ）。
import { describe, expect, test } from 'vitest';
import { HostClient } from '../../src/cli/hostClient';
import type { PublishBody } from '../../src/shared';

const BASE = 'https://ronten-sample.example.workers.dev';
const CREDENTIALS = { kind: 'basic', user: 'sato', password: 'pass-1234' } as const;

const clientWith = (fetchFn: typeof globalThis.fetch) => new HostClient(BASE, CREDENTIALS, fetchFn);

describe('HostClient の失敗', () => {
  test('fetch が失敗したら、ホストに届かない失敗を返す（パスワードは文に出さない）', async () => {
    const client = clientWith(async () => {
      throw new TypeError('fetch failed');
    });
    const r = await client.status();
    expect(r).toEqual({ ok: false, errors: [{ errors: [`ホスト ${BASE} に届きません：fetch failed`] }] });
    expect(JSON.stringify(r)).not.toContain('pass-1234');
  });

  test('応答の本文が JSON でなければ、読めない失敗を返す', async () => {
    const client = clientWith(async () => new Response('<html>ログイン</html>', { status: 200 }));
    const r = await client.status();
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]?.errors.join('\n')).toContain('ホストの応答（/api/host/status）');
  });

  test('応答の本文を読み切れなければ、応答を読めない失敗を返す', async () => {
    const broken = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error('接続が切れました'));
      },
    });
    const client = clientWith(async () => new Response(broken, { status: 200 }));
    const r = await client.status();
    expect(r).toEqual({ ok: false, errors: [{ errors: [`ホスト ${BASE} の応答を読めません：接続が切れました`] }] });
  });

  test('直列化できない本文（BigInt・循環）は、送らずに例外のまま投げる（ronten の不具合）', async () => {
    let calls = 0;
    const client = clientWith(async () => {
      calls++;
      return new Response('{}');
    });
    // 型の外の値を、わざと境界の内側へ入れる（直列化できない本文を作る）
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    await expect(client.publish({ big: 1n } as unknown as PublishBody)).rejects.toThrow(TypeError);
    await expect(client.publish(circular as unknown as PublishBody)).rejects.toThrow(TypeError);
    expect(calls).toBe(0);
  });
});
