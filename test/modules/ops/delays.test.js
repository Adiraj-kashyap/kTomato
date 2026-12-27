import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signToken } from '../../../src/modules/auth/guards.js';
import { refused, worldOn } from '../../dispatchWorld.js';
import { bearer } from '../../helpers.js';

const world = worldOn(8);
const read = (app, role) => app.inject({ url: '/api/ops/delays', headers: bearer(signToken(app, { id: '3f0c9a52-6f0e-4a53-9a55-0d4a3c1f7b11', role })) });

test('lists late orders with the reason, the latest first', async (t) => {
  const w = await world(t);
  const set = (id, sql) => w.db.query(`UPDATE orders SET ${sql} WHERE id = $1`, [id]);
  const [fine, waiting, refusedTwice, cancelled, old, silent] = [await w.ready(), await w.ready(), await w.ready(), await w.ready(), await w.ready(), await w.ready()];
  await set(waiting, "ready_at = now() - interval '90 s'");
  await set(refusedTwice, "ready_at = now() - interval '300 s'");
  await w.db.query("INSERT INTO order_events (order_id, type) VALUES ($1, 'OFFERED'), ($1, 'OFFER_EXPIRED'), ($1, 'OFFERED'), ($1, 'OFFER_DECLINED')", [refusedTwice]);
  await set(cancelled, "status = 'CANCELLED', cancelled_at = now() - interval '23 hours'");
  await set(old, "status = 'CANCELLED', cancelled_at = now() - interval '25 hours'");
  // The rider pinged when it was made, so only the time of that ping makes this order on time.
  await set(silent, `rider_id = '${w.rider.id}', assigned_at = now() - interval '200 s'`);

  const res = await read(w.app, 'admin');
  assert.equal(res.statusCode, 200, res.body);
  const { counts, orders } = res.json();
  assert.deepEqual(counts, { ON_TIME: 2, NO_RIDER_AVAILABLE: 1, RIDERS_NOT_RESPONDING: 1, CANCELLED: 1 });
  assert.deepEqual(orders.map((o) => [o.order_id, o.status, o.delay_reason]), [
    [refusedTwice, 'READY', 'RIDERS_NOT_RESPONDING'], [waiting, 'READY', 'NO_RIDER_AVAILABLE'], [cancelled, 'CANCELLED', 'CANCELLED'],
  ]);
  assert.ok(Math.abs(orders[1].late_by_seconds - 30) <= 3);
  assert.match(orders[1].evidence[0], /no offer made/);
  assert.ok(![fine, old, silent].some((id) => orders.find((o) => o.order_id === id)));
});

test('only an admin may read the delays', async (t) => {
  const { app } = await world(t);
  refused(await app.inject({ url: '/api/ops/delays' }), 401, 'UNAUTHENTICATED');
  for (const role of ['customer', 'restaurant', 'rider']) refused(await read(app, role), 403, 'FORBIDDEN');
});
