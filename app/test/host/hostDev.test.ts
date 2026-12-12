// host dev（Node）：同じアプリを 127.0.0.1 で動かし、写しと列をファイルに置く（止めて動かし直しても残る）。
import fs from 'node:fs';
import { afterEach, describe, expect, test } from 'vitest';
import { type RunningHostDev, startHostDev } from '../../src/server/hostDev';
import { tempDir } from '../support/project';
import { AUTH, publishBody, TEMPLATE, USERS } from './harness';

let running: RunningHostDev | undefined;
afterEach(async () => {
  await running?.close();
  running = undefined;
});

async function start(dir: string, publicDir: string): Promise<RunningHostDev> {
  running = await startHostDev({ dir, port: 0, publicDir, users: USERS });
  return running;
}

const post = (url: string, json: unknown) =>
  fetch(url, {
    method: 'POST',
    headers: { authorization: AUTH, 'content-type': 'application/json', 'x-requested-with': 'ronten' },
    body: JSON.stringify(json),
  });

describe('startHostDev', () => {
  test('127.0.0.1 で待ち受け、写しと列はファイル（0600）に残る', async () => {
    const dir = tempDir();
    const publicDir = tempDir();
    fs.writeFileSync(`${publicDir}/app.html`, TEMPLATE);
    const first = await start(dir, publicDir);
    expect(first.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect((await fetch(`${first.url}/api/state`)).status).toBe(401);
    expect((await post(`${first.url}/api/host/publish`, publishBody())).status).toBe(200);
    expect((await post(`${first.url}/api/op`, { op: 'confirm_decision', decision: 'D-0001' })).status).toBe(200);
    expect(fs.statSync(`${dir}/host.json`).mode & 0o777).toBe(0o600);
    await first.close();
    running = undefined;

    const again = await start(dir, publicDir);
    const ops = await (await fetch(`${again.url}/api/host/ops?after=0`, { headers: { authorization: AUTH } })).json();
    expect(ops).toMatchObject({ ops: [{ seq: 1, op: { op: 'confirm_decision' } }] });
    const page = await fetch(`${again.url}/`, { headers: { authorization: AUTH } });
    expect(await page.text()).toContain('"mode":"host"');
  });
});
