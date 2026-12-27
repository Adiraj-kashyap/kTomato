import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { bearer, createActors, openApp, testApp } from '../../helpers.js';

const pay = (app, token, order_id) => app.inject({ method: 'POST', url: '/api/demo/pay', headers: token ? bearer(token) : {}, payload: { order_id } });

test('a test customer pays only their own order, and paying twice changes nothing', async (t) => {
  const { app, db, beforeClose } = await testApp(t);
  const { restaurants: [restaurant], customers: [customer, stranger] } = await createActors(app, { restaurants: 1, customers: 2 });
  beforeClose(async () => {
    await db.query('DELETE FROM payment_events WHERE order_id IN (SELECT id FROM orders WHERE restaurant_id = $1)', [restaurant.id]);
    await db.query('DELETE FROM orders WHERE restaurant_id = $1', [restaurant.id]);
  });
  const { id } = (await app.inject({
    method: 'POST', url: '/api/orders', headers: { ...bearer(customer.token), 'idempotency-key': randomUUID() },
    payload: { restaurant_id: restaurant.id, items: [{ name: 'Roll', qty: 3, price: 1.45 }] },
  })).json();
  const read = async () => (await app.inject({ url: `/api/orders/${id}`, headers: bearer(customer.token) })).json();

  assert.equal((await pay(app, null, id)).statusCode, 401);
  assert.equal((await pay(app, restaurant.token, id)).statusCode, 403);
  assert.equal((await pay(app, stranger.token, id)).statusCode, 403);
  assert.equal((await read()).payment_status, 'PENDING');
  for (let i = 0; i < 2; i++) assert.equal((await pay(app, customer.token, id)).statusCode, 200);
  const order = await read();
  assert.deepEqual([order.payment_status, order.status, order.timeline.filter((e) => e.type === 'PAYMENT').length], ['PAID', 'ACCEPTED', 1]);

  await db.query('UPDATE orders SET eval_batch = NULL WHERE id = $1', [id]);
  assert.equal((await pay(app, customer.token, id)).statusCode, 403, 'a real order cannot be paid for free');
});

test('the pay route does not exist when the test hook is off', async (t) => {
  const { app } = await openApp(t, { evalEnabled: false });
  assert.equal((await pay(app, null, randomUUID())).statusCode, 404);
});

test('an unknown path is still a JSON 404', async (t) => {
  const { app } = await openApp(t);
  const res = await app.inject('/api/nothing');
  assert.deepEqual([res.statusCode, res.json().error.code], [404, 'NOT_FOUND']);
});
