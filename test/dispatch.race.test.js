import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { dispatchOrder, expireOffer } from '../src/modules/dispatch/service.js';
import { assertLoads, refused, sleep, worldOn } from './dispatchWorld.js';

const world = worldOn(2);

test('the same dispatch job 20 times in parallel makes one offer', async (t) => {
  const w = await world(t, { riders: 5 });
  for (let round = 1; round <= 10; round++) { // the first round also opens the connections, so it hardly races
    const id = await w.ready();
    await Promise.all(Array.from({ length: 20 }, () => dispatchOrder(w.deps, { orderId: id })));
    assert.equal((await w.offersOf(id)).length, 1);
    assert.equal((await w.loads()).reduce((a, b) => a + b), round);
  }
});

test('50 orders and 5 riders with room for 2: 10 offers, every load is 2', async (t) => {
  const w = await world(t, { riders: 5 });
  const ids = await Promise.all(Array.from({ length: 50 }, () => w.ready()));
  await Promise.all(ids.map((orderId) => dispatchOrder(w.deps, { orderId })));
  assert.equal((await w.db.query('SELECT id FROM offers')).length, 10);
  assert.deepEqual(await w.loads(), [2, 2, 2, 2, 2]);
});

test('30 orders at once fill 30 single-slot riders in one go', async (t) => {
  const w = await world(t, { riders: 30, rider_capacity: 1 });
  const ids = await Promise.all(Array.from({ length: 30 }, () => w.ready()));
  await Promise.all(ids.map((orderId) => dispatchOrder(w.deps, { orderId })));
  assert.equal((await w.db.query('SELECT id FROM offers')).length, 30);
});

test('accept against expire, 100 rounds: one outcome, load stays right', async (t) => {
  const w = await world(t);
  const seen = { ACCEPTED: 0, EXPIRED: 0 };
  for (let round = 0; round < 100; round++) {
    const id = await w.ready();
    await dispatchOrder(w.deps, { orderId: id });
    const [offer] = await w.offersOf(id);
    await w.db.query("UPDATE offers SET expires_at = clock_timestamp() + $2 * interval '1 ms' WHERE id = $1", [offer.id, 5 + round % 40]);
    const expire = async () => {
      while (await sleep(1) || (await w.offersOf(id))[0].status === 'PENDING') await expireOffer(w.deps, { orderId: id, offerId: offer.id });
    };
    const accept = async () => { await sleep(round % 7); return w.answer(w.rider, offer); };
    const [res] = await Promise.all([accept(), expire()]);
    const [{ status }] = await w.offersOf(id);
    seen[status]++;
    if (status === 'ACCEPTED') assert.equal(res.statusCode, 200);
    else refused(res, 409, 'OFFER_EXPIRED');
    assert.equal((await w.order(id)).rider_id, status === 'ACCEPTED' ? w.rider.id : null);
    await assertLoads(w.db);
    await w.move(id, 'CANCELLED');
    assert.deepEqual(await w.loads(), [0]);
  }
  t.diagnostic(`outcomes: ${JSON.stringify(seen)}`);
  assert.ok(seen.ACCEPTED && seen.EXPIRED, 'both sides must win sometimes, or this is no race');
});

test('accept against cancel, 100 rounds: the order ends cancelled and the slot is free', async (t) => {
  const w = await world(t);
  const accepted = { 200: 0, 409: 0 };
  for (let round = 0; round < 100; round++) {
    const id = await w.ready();
    await dispatchOrder(w.deps, { orderId: id });
    const [offer] = await w.offersOf(id);
    const race = [() => w.answer(w.rider, offer), async () => { await setImmediate(); if (round % 3) await w.order(id); return w.move(id, 'CANCELLED'); }];
    if (round % 2) race.reverse();
    const results = await Promise.all(race.map((run) => run()));
    const [accept, cancel] = round % 2 ? results.reverse() : results;
    assert.equal(cancel.statusCode, 200);
    accepted[accept.statusCode]++;
    if (accept.statusCode !== 200) refused(accept, 409, 'OFFER_NOT_OPEN');
    assert.equal((await w.offersOf(id))[0].status, 'REVOKED');
    assert.deepEqual(await w.loads(), [0]);
    await assertLoads(w.db);
  }
  t.diagnostic(`accept answers: ${JSON.stringify(accepted)}`);
  assert.ok(accepted[200] && accepted[409], 'both sides must win sometimes, or this is no race');
});
