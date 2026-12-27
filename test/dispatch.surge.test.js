import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signToken } from '../src/modules/auth/guards.js';
import { dispatchOrder } from '../src/modules/dispatch/service.js';
import { updateSurge } from '../src/modules/dispatch/surge.js';
import { recordLocation } from '../src/modules/riders/location.js';
import { keys } from '../src/redis.js';
import { worldOn } from './dispatchWorld.js';
import { bearer } from './helpers.js';

const world = worldOn(12);
const KM = 1 / 111.195; // degrees of latitude

test('the ratio is waiting orders per free slot near the restaurant, and ops can see it', async (t) => {
  const w = await world(t, { riders: 1 }); // two slots
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push(await w.ready());
  const area = { restaurant_id: w.restaurant.id, waiting: 3, free_slots: 2, ratio: 1.5 };
  assert.deepEqual(await updateSurge(w.deps), [{ ...area, surging: false }]); // only above 1.5
  assert.equal((await w.queue.counts()).prioritized, 0);

  ids.push(await w.ready());
  const [now] = await updateSurge(w.deps);
  assert.deepEqual(now, { ...area, waiting: 4, ratio: 2, surging: true });
  assert.equal((await w.queue.counts()).prioritized, 4, 'the oldest orders get a job ahead of repairs');
  const ttl = await w.redis.commands.ttl(keys.surge);
  assert.ok(ttl > 0 && ttl <= 30);
  const admin = bearer(signToken(w.app, { id: w.rider.id, role: 'admin' }));
  assert.deepEqual((await w.app.inject({ url: '/api/ops/metrics', headers: admin })).json().surge, [now]);

  await w.db.query('DELETE FROM orders');
  assert.deepEqual(await updateSurge(w.deps), []);
  assert.equal(await w.redis.commands.exists(keys.surge), 0);
});

test('no rider at all is a surge without a ratio', async (t) => {
  const w = await world(t, { riders: 0 });
  await w.ready();
  assert.deepEqual(await updateSurge(w.deps), [{ restaurant_id: w.restaurant.id, waiting: 1, free_slots: 0, ratio: null, surging: true }]);
});

// One rider holds an order picked up 800 m away. A nearer one is free. Only a surge combines orders that far apart.
async function secondOrder(t, overrides) {
  const w = await world(t, { riders: 2 }, overrides);
  const [holder, nearer] = w.riders;
  const [{ lat, lng }] = await w.db.query('SELECT lat, lng FROM users WHERE id = $1', [w.restaurant.id]);
  await recordLocation(w.redis.commands, [{ id: holder.id, lat, lng }, { id: nearer.id, lat: lat + 2 * KM, lng }]);
  const first = await w.ready();
  await dispatchOrder(w.deps, { orderId: first });
  assert.equal((await w.answer(holder, (await w.offersOf(first))[0])).statusCode, 200);
  await recordLocation(w.redis.commands, [{ id: nearer.id, lat: lat + 0.8 * KM, lng }]);
  const second = await w.ready(0.8);
  await w.redis.commands.hset(keys.surge, w.restaurant.id, JSON.stringify({ surging: true }));
  await dispatchOrder(w.deps, { orderId: second });
  return { holder, nearer, offer: (await w.offersOf(second))[0] };
}

test('in a surge, orders 800 m apart share a trip', async (t) => {
  const { holder, offer } = await secondOrder(t);
  assert.equal(offer.rider_id, holder.id);
});

test('SURGE=false: they do not', async (t) => {
  const { nearer, offer } = await secondOrder(t, { surge: false });
  assert.equal(offer.rider_id, nearer.id);
});
