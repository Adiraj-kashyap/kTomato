import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batchScore } from '../src/modules/dispatch/scoring.js';
import { dispatchOrder } from '../src/modules/dispatch/service.js';
import { recordLocation } from '../src/modules/riders/location.js';
import { worldOn } from './dispatchWorld.js';

const world = worldOn(1);
const KM = 1 / 111.195; // degrees of latitude
const trip = (pickupKm, dropKm, eastKm = 0) => ({ pickup_lat: pickupKm * KM, pickup_lng: 0, drop_lat: dropKm * KM, drop_lng: eastKm * KM });

test('two orders the same way save a trip, others do not', () => {
  assert.equal(batchScore(trip(0, 3), trip(0, 3)), 3000);
  assert.equal(batchScore(trip(0, 2), trip(0.4, 3)), 1600); // 0 to 3 km once, instead of 2 and 2.6 km
  assert.equal(batchScore(trip(0, 3), trip(0.6, 3)), null, 'pickups too far apart');
  assert.ok(batchScore(trip(0, 3), trip(0.6, 3), 1000), 'a wider limit allows it');
  assert.equal(batchScore(trip(0, 3), trip(0, -3)), null, 'opposite ways');
});

test('the first customer waits less than 6 minutes longer, whatever the trip saves', () => {
  assert.equal(batchScore(trip(0, 10), trip(-0.4, 10)), 9600);
  assert.equal(batchScore(trip(0, 10), trip(-0.9, 10), 1000), null, 'fetching the second order takes too long');
  // Second drop first would save 30%, but takes 9 minutes. First drop first saves only 16%.
  assert.equal(batchScore(trip(0, 9), trip(0, 6, 3)), null);
});

// The first rider holds an order. The second one is nearer to the restaurant, but has nothing to combine.
async function heldAndNearer(t, overrides) {
  const w = await world(t, { riders: 2 }, overrides);
  const [holder, nearer] = w.riders;
  const [{ lat, lng }] = await w.db.query('SELECT lat, lng FROM users WHERE id = $1', [w.restaurant.id]);
  await recordLocation(w.redis.commands, [{ id: holder.id, lat, lng }, { id: nearer.id, lat: lat + 2 * KM, lng }]);
  const first = await w.ready();
  await dispatchOrder(w.deps, { orderId: first });
  const [offer] = await w.offersOf(first);
  assert.equal(offer.rider_id, holder.id);
  assert.equal((await w.answer(holder, offer)).statusCode, 200);
  await recordLocation(w.redis.commands, [{ id: holder.id, lat: lat + KM, lng }, { id: nearer.id, lat, lng }]);
  const second = await w.ready();
  await dispatchOrder(w.deps, { orderId: second });
  return { w, holder, nearer, first, second, offer: (await w.offersOf(second))[0] };
}

test('a second order for the same way goes to the rider who holds the first, and says so', async (t) => {
  const { w, holder, first, second, offer } = await heldAndNearer(t);
  assert.equal(offer.rider_id, holder.id);
  const [seen] = await w.visible(holder);
  assert.equal(seen.batch.with_order_id, first);
  assert.ok(seen.batch.saved_m > 0);
  const [event] = await w.db.query("SELECT data FROM order_events WHERE order_id = $1 AND type = 'OFFERED'", [second]);
  assert.deepEqual(event.data, { batch: seen.batch });
});

test('BATCHING=false: the nearest rider gets it', async (t) => {
  const { nearer, offer } = await heldAndNearer(t, { batching: false });
  assert.deepEqual([offer.rider_id, offer.batch], [nearer.id, null]);
});

test('no batch with an order that is already picked up', async (t) => {
  const w = await world(t, { riders: 1 });
  const first = await w.ready();
  await dispatchOrder(w.deps, { orderId: first });
  await w.answer(w.rider, (await w.offersOf(first))[0]);
  assert.equal((await w.move(first, 'PICKED_UP', w.rider)).statusCode, 200);
  const second = await w.ready();
  await dispatchOrder(w.deps, { orderId: second });
  assert.equal((await w.offersOf(second))[0].batch, null);
});
