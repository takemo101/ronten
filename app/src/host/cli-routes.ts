// 手元の CLI が使う管理の経路（`/api/host/…`）：今の状態・op の列・写しを置く・取り込んだと知らせる・API キー。
// 認証（社内の人）と CSRF の検査は、これを載せる createHostApp のミドルウェアが先に済ませる。
//
//   GET  /status・GET /ops?after=・POST /publish・POST /ack
//   POST・GET /keys・DELETE /keys/:id
import { Hono } from 'hono';
import {
  ackBodySchema,
  ackOps,
  createKey,
  deleteKey,
  type HostCore,
  hostOps,
  hostStatus,
  keyAddBodySchema,
  listKeys,
  parseHostInput,
  publishBodySchema,
  publishCopy,
} from '../shared';
import { LIMITS, readJson } from './body';
import { failFirst, invalid } from './reply';

export function hostCliRoutes(core: HostCore): Hono {
  const routes = new Hono();

  routes.get('/status', async (c) => c.json(await hostStatus(core)));

  routes.get('/ops', async (c) => {
    const raw = c.req.query('after') ?? '0';
    if (!/^\d{1,15}$/.test(raw)) return invalid(c, ['after は 0 以上の整数にしてください']);
    return c.json(await hostOps(core, Number(raw)));
  });

  routes.post('/publish', async (c) => {
    const body = parseHostInput(publishBodySchema, await readJson(c, LIMITS.publish), '本文');
    if (!body.ok) return invalid(c, body.errors);
    const r = await publishCopy(core, body.value);
    return r.ok ? c.json(r.value) : failFirst(c, r.errors);
  });

  routes.post('/ack', async (c) => {
    const body = parseHostInput(ackBodySchema, await readJson(c, LIMITS.small), '本文');
    if (!body.ok) return invalid(c, body.errors);
    return c.json(await ackOps(core, body.value.through));
  });

  routes.get('/keys', async (c) => c.json({ keys: await listKeys(core) }));

  routes.post('/keys', async (c) => {
    const body = parseHostInput(keyAddBodySchema, await readJson(c, LIMITS.small), '本文');
    if (!body.ok) return invalid(c, body.errors);
    const r = await createKey(core, body.value);
    return r.ok ? c.json(r.value) : failFirst(c, r.errors);
  });

  routes.delete('/keys/:id', async (c) => {
    const r = await deleteKey(core, c.req.param('id'));
    return r.ok ? c.json({ ok: true }) : failFirst(c, r.errors);
  });

  return routes;
}
