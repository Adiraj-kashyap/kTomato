import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signToken } from '../../../src/modules/auth/guards.js';
import { refused, worldOn } from '../../dispatchWorld.js';
import { bearer } from '../../helpers.js';

const world = worldOn(6);
const read = (app, role) => app.inject({ url: '/api/ops/metrics', headers: bearer(signToken(app, { id: '3f0c9a52-6f0e-4a53-9a55-0d4a3c1f7b11', role })) });

test('counts orders, offers, riders and jobs, and times READY to the first offer', async (t) => {
  const w = await world(t, { riders: 2 });
  assert.deepEqual((await read(w.app, 'admin')).json().dispatch, { orders: 0, p50_ms: null, p95_ms: null });

  const event = (id, type, at, status) => w.db.query(
    "INSERT INTO order_events (order_id, type, data, at) VALUES ($1, $2, $3, timestamptz '2026-01-01' + make_interval(secs => $4))", [id, type, { status }, at]);
  const ids = [await w.ready(), await w.ready(), await w.ready()];
  for (const [i, wait] of [0.1, 0.3].entries()) {
    await event(ids[i], 'STATUS', 0, 'ACCEPTED');
    await event(ids[i], 'STATUS', 5, 'READY');
    await event(ids[i], 'OFFERED', 5 + wait);
    await event(ids[i], 'OFFERED', 60); // a second offer is not dispatch time
  }
  await event(ids[2], 'STATUS', 5, 'READY'); // no offer yet
  await w.db.query("INSERT INTO offers (order_id, rider_id, distance_m, expires_at) SELECT $1, $2, 5, now() + interval '30 s'", [ids[2], w.rider.id]);
  await w.db.query('UPDATE riders SET load = 1 WHERE id = $1', [w.rider.id]);
  await w.queue.dispatch([ids[0]]);
  await w.queue.dispatch([ids[1]], { delay: 60_000 });
  await w.queue.dispatch([ids[2]], { tag: 'sweep', priority: 1 });

  const res = await read(w.app, 'admin');
  assert.equal(res.statusCode, 200, res.body);
  const { server, ...counters } = res.json();
  assert.ok(server.cpu_s > 0 && server.uptime_s > 0);
  assert.deepEqual(counters, {
    orders: { READY: 3 }, open_offers: 1, online_riders: 2, queue: { waiting: 1, prioritized: 1, active: 0, delayed: 1 },
    dispatch: { orders: 2, p50_ms: 200, p95_ms: 290 }, surge: [],
  });
});

test('only an admin may read the metrics', async (t) => {
  const { app } = await world(t);
  refused(await app.inject({ url: '/api/ops/metrics' }), 401, 'UNAUTHENTICATED');
  for (const role of ['customer', 'restaurant', 'rider']) refused(await read(app, role), 403, 'FORBIDDEN');
});

test('without Redis the numbers from Postgres still arrive', async (t) => {
  const w = await world(t);
  await w.ready();
  w.redis.commands.disconnect();
  const res = await read(w.app, 'admin');
  assert.equal(res.statusCode, 200, res.body);
  const { orders, online_riders, queue, surge } = res.json();
  assert.deepEqual({ orders, online_riders, queue, surge }, { orders: { READY: 1 }, online_riders: null, queue: null, surge: null });
});
