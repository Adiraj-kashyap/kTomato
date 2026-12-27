import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dispatchOrder } from '../../../src/modules/dispatch/service.js';
import { sleep, until, worldOn } from '../../dispatchWorld.js';

const world = worldOn(12);

test('only an offer nobody answered gets an expiry job', async (t) => {
  const w = await world(t, {}, { offerTtlSeconds: 1 }); // no worker, so jobs stay in the queue
  const waiting = async () => (await w.queue.counts()).waiting;
  for (const answer of ['accept', 'decline']) {
    const id = await w.ready();
    await dispatchOrder(w.deps, { orderId: id });
    const [offer] = await w.offersOf(id);
    assert.equal((await w.answer(w.rider, offer, answer)).statusCode, 200);
    if (answer === 'accept') await w.move(id, 'CANCELLED');
  }
  const answered = await waiting();
  await sleep(1300);
  assert.equal(await waiting(), answered);
  const ignored = await w.ready();
  await dispatchOrder(w.deps, { orderId: ignored });
  await until(async () => await waiting() === answered + 1, 'the expiry job', 2000);
});
