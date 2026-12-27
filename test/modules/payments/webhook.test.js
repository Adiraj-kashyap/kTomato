import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { payOrder, sign } from '../../../src/modules/payments/provider.js';
import { bearer, createActors, testApp } from '../../helpers.js';

const now = () => Math.floor(Date.now() / 1000);
const URL = '/api/payments/webhook';

async function world(t, overrides) {
  const { app, db, config, beforeClose } = await testApp(t, overrides);
  const { restaurants: [restaurant], customers: [customer] } = await createActors(app, { restaurants: 1, customers: 1 });
  beforeClose(async () => {
    await db.query('DELETE FROM payment_events WHERE order_id IN (SELECT id FROM orders WHERE restaurant_id = $1)', [restaurant.id]);
    await db.query('DELETE FROM orders WHERE restaurant_id = $1', [restaurant.id]);
  });
  const create = async () => (await app.inject({
    method: 'POST', url: '/api/orders', headers: { ...bearer(customer.token), 'idempotency-key': randomUUID() },
    payload: { restaurant_id: restaurant.id, items: [{ name: 'Roll', qty: 3, price: 1.45 }] },
  })).json();
  const move = (id, status) => app.inject({ method: 'POST', url: `/api/orders/${id}/status`, headers: bearer(restaurant.token), payload: { status } });
  const post = ({ raw, headers }) => app.inject({ method: 'POST', url: URL, headers: { 'content-type': 'application/json', ...headers }, payload: raw });
  const send = (event, { seconds = now(), secret = config.webhookSecret } = {}) => {
    const raw = JSON.stringify(event);
    return post({ raw, headers: { 'X-Signature': sign(raw, secret, seconds) } });
  };
  // Everything a payment can change.
  const state = async (id) => {
    const [order] = await db.query('SELECT status, payment_status FROM orders WHERE id = $1', [id]);
    const payments = await db.query('SELECT outcome FROM payment_events WHERE order_id = $1 ORDER BY received_at', [id]);
    const events = await db.query('SELECT type FROM order_events WHERE order_id = $1 ORDER BY id', [id]);
    return [order.status, order.payment_status, payments.map((p) => p.outcome).join(), events.map((e) => e.type).join()];
  };
  return { app, config, create, move, post, send, state };
}
const eventFor = (order, amount = order.total, id = `evt_${randomUUID()}`) => ({ id, type: 'payment.succeeded', data: { order_id: order.id, amount } });
const answered = (res, duplicate) => assert.deepEqual([res.statusCode, res.json()], [200, { received: true, duplicate }], res.body);
const refused = (res, status, code) => assert.deepEqual([res.statusCode, res.json().error?.code], [status, code], res.body);

const UNPAID = ['PLACED', 'PENDING', '', 'STATUS'];
const APPLIED = ['ACCEPTED', 'PAID', 'APPLIED', 'STATUS,PAYMENT,STATUS'];

test('a valid payment pays and accepts the order', async (t) => {
  const w = await world(t);
  const order = await w.create();
  assert.equal(order.total, 4.35); // 4.35 * 100 is 434.99999999999994
  answered(await payOrder(w.post, w.config.webhookSecret, order), false);
  assert.deepEqual(await w.state(order.id), APPLIED);
});

test('rejected events change nothing', async (t) => {
  const w = await world(t);
  const order = await w.create();
  const event = eventFor(order);
  const raw = JSON.stringify(event);
  const signature = sign(raw, w.config.webhookSecret, now());
  refused(await w.send(event, { secret: 'wrong' }), 401, 'BAD_SIGNATURE');
  refused(await w.post({ raw }), 401, 'BAD_SIGNATURE');
  refused(await w.post({ raw: `${raw} `, headers: { 'X-Signature': signature } }), 401, 'BAD_SIGNATURE');
  refused(await w.app.inject({ method: 'POST', url: URL, headers: { 'X-Signature': signature } }), 401, 'BAD_SIGNATURE');
  for (const skew of [-400, 400]) refused(await w.send(event, { seconds: now() + skew }), 401, 'STALE_SIGNATURE');
  for (const amount of [1, order.total + 0.01, -order.total, 1e300]) refused(await w.send(eventFor(order, amount)), 422, 'AMOUNT_MISMATCH');
  for (const data of [undefined, {}, { order_id: order.id }, { order_id: 'x', amount: 1 }, { order_id: order.id, amount: '4.35' }]) refused(await w.send({ ...event, data }), 400, 'VALIDATION_ERROR');
  refused(await w.send({ ...event, id: undefined }), 400, 'VALIDATION_ERROR');
  refused(await w.send({ ...event, id: 'a\u0000b' }), 400, 'VALIDATION_ERROR');
  refused(await w.send(eventFor({ id: randomUUID(), total: 1 })), 404, 'ORDER_NOT_FOUND');
  assert.deepEqual(await w.state(order.id), UNPAID);
});

test('an unknown event type is received and ignored', async (t) => {
  const w = await world(t);
  const order = await w.create();
  answered(await w.send({ ...eventFor(order), type: 'payment.failed' }), false);
  answered(await w.send({ id: 'evt_x', type: 'customer.created' }), false);
  assert.deepEqual(await w.state(order.id), UNPAID);
});

test('a wrong amount does not use up the event id', async (t) => {
  const w = await world(t);
  const order = await w.create();
  const event = eventFor(order);
  refused(await w.send(eventFor(order, 1, event.id)), 422, 'AMOUNT_MISMATCH');
  answered(await w.send(event), false);
  assert.deepEqual(await w.state(order.id), APPLIED);
});

test('the same event 10 times in parallel applies once', async (t) => {
  const w = await world(t);
  const order = await w.create();
  const event = eventFor(order);
  const all = await Promise.all(Array.from({ length: 10 }, () => w.send(event)));
  assert.deepEqual(all.map((r) => r.statusCode), Array(10).fill(200));
  assert.equal(all.filter((r) => !r.json().duplicate).length, 1);
  assert.deepEqual(await w.state(order.id), APPLIED);
});

test('one event id for two orders in parallel pays only one', async (t) => {
  const w = await world(t);
  const orders = [await w.create(), await w.create()];
  const all = await Promise.all(orders.map((order) => w.send(eventFor(order, order.total, `evt_shared_${orders[0].id}`))));
  assert.deepEqual(all.map((r) => r.statusCode).sort(), [200, 409]);
  const paid = (await Promise.all(orders.map((o) => w.state(o.id)))).filter(([, payment]) => payment === 'PAID');
  assert.equal(paid.length, 1);
});

test('a used id with a different body is refused', async (t) => {
  const w = await world(t);
  const order = await w.create();
  const event = eventFor(order);
  answered(await w.send(event), false);
  refused(await w.send(eventFor(order, 1, event.id)), 409, 'EVENT_ID_REUSED');
  assert.deepEqual(await w.state(order.id), APPLIED);
});

test('a repeat or a second payment after READY does not move the order back', async (t) => {
  const w = await world(t);
  const order = await w.create();
  const event = eventFor(order);
  await w.send(event);
  assert.equal((await w.move(order.id, 'READY')).statusCode, 200);
  answered(await w.send(event), true);
  answered(await w.send(eventFor(order)), false);
  assert.deepEqual(await w.state(order.id), ['READY', 'PAID', 'APPLIED,ALREADY_PAID', 'STATUS,PAYMENT,STATUS,STATUS']);
});

test('paying a cancelled order leaves it cancelled, with a refund due', async (t) => {
  const w = await world(t);
  const order = await w.create();
  await w.move(order.id, 'CANCELLED');
  answered(await w.send(eventFor(order)), false);
  assert.deepEqual(await w.state(order.id), ['CANCELLED', 'REFUND_DUE', 'REFUND_DUE', 'STATUS,STATUS,PAYMENT']);
});

test('a payment racing a cancel never accepts a cancelled order', async (t) => {
  const w = await world(t);
  for (let round = 0; round < 10; round++) {
    const order = await w.create();
    const [paid, cancelled] = await Promise.all([w.send(eventFor(order)), w.move(order.id, 'CANCELLED')]);
    assert.deepEqual([paid.statusCode, cancelled.statusCode], [200, 200]);
    assert.deepEqual((await w.state(order.id)).slice(0, 2), ['CANCELLED', 'REFUND_DUE']);
  }
});

test('with automatic accept off, the restaurant accepts a paid order', async (t) => {
  const w = await world(t, { autoAcceptOnPayment: false });
  const order = await w.create();
  await w.send(eventFor(order));
  assert.deepEqual(await w.state(order.id), ['PLACED', 'PAID', 'APPLIED', 'STATUS,PAYMENT']);
  assert.equal((await w.move(order.id, 'ACCEPTED')).statusCode, 200);
});
