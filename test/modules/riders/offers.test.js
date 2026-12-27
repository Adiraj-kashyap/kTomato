import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dispatchOrder } from '../../../src/modules/dispatch/service.js';
import { worldOn } from '../../dispatchWorld.js';
import { bearer, createActors, testApp } from '../../helpers.js';

const world = worldOn(9);

test('a rider who just saw an empty list sees a new offer at once', async (t) => {
  const w = await world(t);
  assert.deepEqual(await w.visible(w.rider), []);
  const id = await w.ready();
  await dispatchOrder(w.deps, { orderId: id });
  assert.deepEqual((await w.visible(w.rider)).map((offer) => offer.order_id), [id]);
});

test('a rider sees only open, unexpired offers', async (t) => {
  const { app, db } = await testApp(t);
  const { riders: [rider], customers: [customer], restaurants: [restaurant] } = await createActors(app, { riders: 1, customers: 1, restaurants: 1 });
  const offer = async (key, status, expiresIn) => {
    const [order] = await db.query(`INSERT INTO orders (customer_id, restaurant_id, status, payment_status, items, total_paise, pickup_lat, pickup_lng, drop_lat, drop_lng, idempotency_key, request_hash)
      VALUES ($1, $2, 'READY', 'PAID', '[]', 100, 12.97, 80.22, 12.99, 80.24, $3, 'x') RETURNING id`, [customer.id, restaurant.id, key]);
    const [row] = await db.query('INSERT INTO offers (order_id, rider_id, status, distance_m, expires_at) VALUES ($1, $2, $3, 420, now() + $4::interval) RETURNING id, expires_at', [order.id, rider.id, status, expiresIn]);
    return { offer_id: row.id, order_id: order.id, expires_at: row.expires_at.toISOString(), distance_m: 420, batch: null, pickup: { lat: 12.97, lng: 80.22 } };
  };
  try {
    const open = await offer('open', 'PENDING', '30 seconds');
    await offer('late', 'PENDING', '-1 second');
    await offer('declined', 'DECLINED', '30 seconds');

    const res = await app.inject({ url: `/api/riders/${rider.id}/offers`, headers: bearer(rider.token) });
    assert.deepEqual(res.json(), { offers: [open] });
  } finally {
    await db.query('DELETE FROM orders WHERE customer_id = $1', [customer.id]); // a later sweep must not find these
  }
});
