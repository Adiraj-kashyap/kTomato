import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rank } from '../src/modules/dispatch/scoring.js';
import { LAST_ATTEMPT } from '../src/modules/dispatch/queue.js';
import { dispatchOrder } from '../src/modules/dispatch/service.js';
import { sweep } from '../src/modules/dispatch/sweeper.js';
import { startWorker } from '../src/modules/dispatch/worker.js';
import { keys } from '../src/redis.js';
import { ownStores, refused, sleep, until, worldOn } from './dispatchWorld.js';
import { bearer, createActors, testApp } from './helpers.js';

const world = worldOn(3);

test('rank: own batch, then fewest past offers, then distance', () => {
  const rider = (id, distance_m, eval_batch, past_offers = 0) => ({ id, distance_m, eval_batch, past_offers });
  const all = [rider('stranger', 1, null), rider('again', 2, 'b', 1), rider('far', 9, 'b'), rider('near', 5, 'b')];
  assert.deepEqual(rank(all, { eval_batch: 'b' }).map((r) => r.id), ['near', 'far', 'again', 'stranger']);
  assert.deepEqual(rank(all, { eval_batch: null }).map((r) => r.id), ['stranger', 'near', 'far', 'again']);
});

test('20 parallel accepts: one 200, and strangers get nothing', async (t) => {
  const w = await world(t, { riders: 2 });
  const id = await w.ready();
  await dispatchOrder(w.deps, { orderId: id });
  const [offer] = await w.offersOf(id);
  const owner = w.riders.find((r) => r.id === offer.rider_id);
  const thief = w.riders.find((r) => r !== owner);
  for (const path of ['accept', 'decline']) {
    refused(await w.answer(thief, offer, path), 403, 'FORBIDDEN');
    refused(await w.post(`/api/riders/${owner.id}/offers/${offer.id}/${path}`, thief), 403, 'FORBIDDEN');
    refused(await w.answer(owner, { id: randomUUID() }, path), 404, 'OFFER_NOT_FOUND');
  }
  const all = await Promise.all(Array.from({ length: 20 }, () => w.answer(owner, offer)));
  const wins = all.filter((r) => r.statusCode === 200);
  assert.deepEqual(wins.map((r) => r.json()), [{ offer_id: offer.id, order_id: id, status: 'ACCEPTED' }]);
  all.filter((r) => r.statusCode !== 200).forEach((r) => refused(r, 409, 'OFFER_NOT_OPEN'));
  assert.deepEqual(await w.redis.commands.smembers(keys.riderOrders(owner.id)), [id]);
  await w.move(id, 'PICKED_UP', owner);
  await w.move(id, 'DELIVERED', owner);
  assert.deepEqual(await w.redis.commands.smembers(keys.riderOrders(owner.id)), []);
});

test('a late accept is refused before any expiry job ran', async (t) => {
  const w = await world(t);
  const id = await w.ready();
  await dispatchOrder(w.deps, { orderId: id });
  const [offer] = await w.offersOf(id);
  await w.overdue(offer.id);
  for (const path of ['accept', 'decline']) refused(await w.answer(w.rider, offer, path), 409, 'OFFER_EXPIRED');
  assert.deepEqual([(await w.offersOf(id))[0].status, (await w.order(id)).rider_id], ['PENDING', null]);
});

test('a rider who let the order pass does not hide a free rider further away', async (t) => {
  const w = await world(t, { riders: 2 });
  const { lat, lng } = (await w.db.query('SELECT lat, lng FROM users WHERE id = $1', [w.restaurant.id]))[0];
  const [near, far] = w.riders;
  await w.post(`/api/riders/${near.id}/location`, near, { lat, lng });
  await w.post(`/api/riders/${far.id}/location`, far, { lat: lat + 0.045, lng }); // 5 km, outside the first ring
  const id = await w.ready();
  const asked = [];
  for (let i = 0; i < 3; i++) {
    await dispatchOrder(w.deps, { orderId: id });
    const offer = await w.liveOffer(id);
    asked.push(offer.rider_id);
    assert.equal((await w.answer(w.riders.find((r) => r.id === offer.rider_id), offer, 'decline')).statusCode, 200);
  }
  assert.deepEqual(asked, [near.id, far.id, near.id]);
});

test('only online riders within 8 km, and the nearer one wins', async (t) => {
  const w = await world(t, { riders: 2 });
  const far = await w.ready(12);
  await dispatchOrder(w.deps, { orderId: far });
  assert.deepEqual(await w.offersOf(far), []);
  const wide = await w.ready(6); // outside the 3 km ring
  await dispatchOrder(w.deps, { orderId: wide });
  assert.equal((await w.offersOf(wide)).length, 1);

  const { lat, lng } = (await w.db.query('SELECT lat, lng FROM users WHERE id = $1', [w.restaurant.id]))[0];
  const [near, silent] = w.riders;
  await w.post(`/api/riders/${near.id}/location`, near, { lat: lat + 0.01, lng });
  await w.post(`/api/riders/${silent.id}/location`, silent, { lat, lng });
  const first = await w.ready();
  await dispatchOrder(w.deps, { orderId: first });
  assert.equal((await w.offersOf(first))[0].rider_id, silent.id);
  await w.redis.commands.zadd(keys.seen, Date.now() - 61_000, silent.id);
  const second = await w.ready();
  await dispatchOrder(w.deps, { orderId: second });
  assert.equal((await w.offersOf(second))[0].rider_id, near.id);
});

test('with the worker: an ignored offer goes to the other rider, a declined one at once', async (t) => {
  const w = await world(t, { riders: 2 }, { worker: true, offerTtlSeconds: 1 });
  const id = await w.ready();
  await w.queue.dispatch([id]);
  const first = await w.liveOffer(id);
  const second = await until(async () => (await w.offersOf(id)).find((f) => f.id !== first.id), 'a second offer', 3000);
  assert.notEqual(second.rider_id, first.rider_id);
  assert.equal((await w.offersOf(id))[0].status, 'EXPIRED');
  assert.equal((await w.answer(w.riders.find((r) => r.id === second.rider_id), second, 'decline')).statusCode, 200);
  refused(await w.answer(w.riders.find((r) => r.id === second.rider_id), second), 409, 'OFFER_NOT_OPEN'); // no way back
  const third = await until(async () => (await w.offersOf(id))[2], 'a third offer', 500);
  assert.equal((await w.answer(w.riders.find((r) => r.id === third.rider_id), third)).statusCode, 200);
  const types = (await w.db.query('SELECT type FROM order_events WHERE order_id = $1 ORDER BY id', [id])).map((e) => e.type);
  assert.deepEqual(types, ['OFFERED', 'OFFER_EXPIRED', 'OFFERED', 'OFFER_DECLINED', 'OFFERED', 'ASSIGNED']);
});

test('with the worker: room for 2 holds 2 of 5, and delivery or cancel brings the next at once', async (t) => {
  const w = await world(t, {}, { worker: true });
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push(await w.ready());
  await w.queue.dispatch(ids, { attempt: LAST_ATTEMPT }); // no retries, so only a wake-up can bring the next offer
  await until(async () => (await w.visible(w.rider)).length === 2, 'two offers');
  await sleep(300);
  const held = await w.visible(w.rider);
  assert.equal(held.length, 2);
  for (const offer of held) assert.equal((await w.answer(w.rider, offer)).statusCode, 200);
  assert.deepEqual(await w.visible(w.rider), []);

  const start = Date.now();
  await w.move(held[0].order_id, 'PICKED_UP', w.rider);
  await w.move(held[0].order_id, 'DELIVERED', w.rider);
  const [next] = await until(async () => { const v = await w.visible(w.rider); return v.length && v; }, 'an offer after delivery');
  t.diagnostic(`delivered to next offer: ${Date.now() - start} ms`);
  await w.move(next.order_id, 'CANCELLED');
  const [after] = await until(async () => { const v = await w.visible(w.rider); return v.length && v; }, 'an offer after cancel');
  assert.notEqual(after.order_id, next.order_id);
});

test('READY over HTTP is offered at once', async (t) => {
  const w = await world(t, {}, { worker: true });
  const id = await w.ready();
  await w.db.query("UPDATE orders SET status = 'ACCEPTED', ready_at = NULL WHERE id = $1", [id]);
  const start = Date.now();
  assert.equal((await w.move(id, 'READY')).statusCode, 200);
  await w.liveOffer(id);
  t.diagnostic(`READY to offer: ${Date.now() - start} ms`);
});

test('a rider who comes online gets the waiting order', async (t) => {
  const w = await world(t, { riders: 0 }, { worker: true });
  const { riders: [late] } = await createActors(w.app, { riders: 1, near: { lat: 20, lng: 80 } }); // far away
  const id = await w.ready();
  await w.queue.dispatch([id], { attempt: LAST_ATTEMPT }); // nobody is near, and no retry follows
  await sleep(200);
  assert.deepEqual(await w.offersOf(id), []);
  await w.redis.commands.del(keys.riderLocation(late.id)); // silent for a long time
  const start = Date.now();
  await w.post(`/api/riders/${late.id}/location`, late, { lat: 12.97, lng: 80.22 });
  assert.equal((await w.liveOffer(id)).rider_id, late.id);
  t.diagnostic(`online to offer: ${Date.now() - start} ms`);
});

test('the sweeper repairs a lost job and a lost expiry, and a busy order is left alone', async (t) => {
  const w = await world(t, {}, { worker: true });
  assert.equal(await sweep(w.deps), false);
  const id = await w.ready(); // a crash between commit and enqueue looks like this
  await w.db.tx(async (client) => {
    await client.query('SELECT 1 FROM orders WHERE id = $1 FOR UPDATE', [id]);
    const waited = sleep(3000).then(() => { throw new Error('the sweeper waits for the lock'); });
    await Promise.race([sweep(w.deps), waited]);
  });
  assert.equal(await sweep(w.deps), true);
  const offer = await w.liveOffer(id);
  await w.overdue(offer.id);
  assert.equal(await sweep(w.deps), true);
  await until(async () => (await w.offersOf(id))[0].status === 'EXPIRED', 'the expiry');
  await w.liveOffer(id); // the only rider is asked again
});

test('Redis down after the commit: the order is READY, and the request answers', async (t) => {
  const w = await world(t);
  const { app, db } = await testApp(t, { ...await ownStores(3), redisUrl: 'redis://127.0.0.1:1' });
  const id = await w.ready();
  await db.query("UPDATE orders SET status = 'ACCEPTED' WHERE id = $1", [id]);
  const res = await app.inject({ method: 'POST', url: `/api/orders/${id}/status`, payload: { status: 'READY' }, headers: bearer(w.restaurant.token) });
  assert.deepEqual([res.statusCode, res.json().status], [200, 'READY']);
});

test('a new order overtakes the orders the sweeper repeats', async (t) => {
  const w = await world(t);
  for (let i = 0; i < 30; i++) await w.ready(50); // out of reach for every rider
  await sweep(w.deps);
  const fresh = await w.ready();
  await w.queue.dispatch([fresh]);
  const started = [];
  const worker = startWorker(w.deps);
  worker.on('active', (job) => started.push(job.data.orderId));
  try {
    await until(() => started.length === 31, 'all jobs');
  } finally {
    await worker.close();
  }
  assert.equal(started[0], fresh);
});
