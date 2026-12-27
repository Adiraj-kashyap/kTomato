import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { seed } from '../../../src/db/seed.js';
import { hashBody, normalise } from '../../../src/modules/orders/body.js';
import { priceItems } from '../../../src/modules/orders/pricing.js';
import { bearer, createActors, testApp } from '../../helpers.js';

const drop = { lat: 12.99, lng: 80.24 };
const items = [{ name: 'Paneer roll', qty: 2, price: 120 }];

async function world(t, counts = {}) {
  const { app, db, beforeClose } = await testApp(t);
  const actors = await createActors(app, { riders: 1, restaurants: 1, customers: 2, ...counts });
  const { restaurants: [restaurant], customers: [customer, stranger], riders: [rider] } = actors;
  // Rows left behind would be found by later sweeps.
  beforeClose(() => db.query('DELETE FROM orders WHERE restaurant_id = $1', [restaurant.id]));
  beforeClose(() => db.query('UPDATE riders SET load = 0 WHERE id = $1', [rider.id])); // the deleted offers held slots
  const send = (method, url, token, payload, headers) => app.inject({ method, url, payload, headers: { ...(token && bearer(token)), ...headers } });
  const create = (body = {}, key = randomUUID(), who = customer) =>
    send('POST', '/api/orders', who.token, { restaurant_id: restaurant.id, items, drop, ...body }, { 'idempotency-key': key });
  const move = (id, status, who, reason) => send('POST', `/api/orders/${id}/status`, who.token, { status, reason });
  const pay = (id) => db.query("UPDATE orders SET payment_status = 'PAID' WHERE id = $1", [id]);
  const events = (id) => db.query("SELECT data->>'status' AS status, actor_role, actor_id FROM order_events WHERE order_id = $1 ORDER BY id", [id]);
  const at = async (status) => {
    const { id } = (await create()).json();
    await pay(id);
    for (const step of ['ACCEPTED', 'READY'].slice(0, ['PLACED', 'ACCEPTED', 'READY'].indexOf(status))) assert.equal((await move(id, step, restaurant)).statusCode, 200);
    return id;
  };
  return { app, db, beforeClose, restaurant, customer, stranger, rider, send, create, move, pay, events, at };
}
// What M06 will do when a rider is offered an order, and accepts.
async function offer(db, orderId, riderId, status) {
  await db.query('UPDATE riders SET load = load + 1 WHERE id = $1', [riderId]);
  await db.query("INSERT INTO offers (order_id, rider_id, status, distance_m, expires_at) VALUES ($1, $2, $3, 10, now() + interval '30 seconds')", [orderId, riderId, status]);
  if (status === 'ACCEPTED') await db.query('UPDATE orders SET rider_id = $2, assigned_at = now() WHERE id = $1', [orderId, riderId]);
}
const load = async (db, id) => (await db.query('SELECT load FROM riders WHERE id = $1', [id]))[0].load;
const refused = (res, status, code) => assert.deepEqual([res.statusCode, res.json().error?.code], [status, code], res.body);

test('a new order has the contract shape', async (t) => {
  const w = await world(t);
  const res = await w.create();
  assert.equal(res.statusCode, 201, res.body);
  assert.equal(res.headers['idempotency-replayed'], undefined);
  const order = res.json();
  assert.equal(Object.keys(order).join(), 'id,status,total,payment_status,customer_id,restaurant_id,rider_id,items,pickup,drop,rider,eta_seconds,eta_at,created_at,timeline');
  assert.deepEqual([order.status, order.total, order.payment_status, order.rider, order.rider_id], ['PLACED', 240, 'PENDING', null, null]);
  assert.deepEqual([order.items, order.drop], [items, drop]);
  assert.deepEqual(order.timeline, [{ type: 'STATUS', status: 'PLACED', at: order.created_at }]);
  assert.ok(order.eta_seconds > 0 && Date.parse(order.eta_at) > Date.now());
});

test('25 parallel creates with one key give one order', async (t) => {
  const w = await world(t);
  const key = randomUUID();
  const all = await Promise.all(Array.from({ length: 25 }, () => w.create({}, key)));
  assert.deepEqual([...new Set(all.map((r) => r.statusCode))], [201]);
  assert.equal(new Set(all.map((r) => r.json().id)).size, 1);
  assert.equal(all.filter((r) => r.headers['idempotency-replayed'] === 'true').length, 24);
  const [{ n }] = await w.db.query('SELECT count(*)::int AS n FROM orders WHERE customer_id = $1', [w.customer.id]);
  assert.equal(n, 1);
  assert.equal((await w.events(all[0].json().id)).length, 1);
});

test('one key: aliases replay, another body is 409, another customer is separate', async (t) => {
  const w = await world(t);
  const key = randomUUID();
  const { id } = (await w.create({}, key)).json();
  const aliased = await w.send('POST', '/api/orders', w.customer.token,
    { dropoff: { lng: drop.lng, lat: drop.lat }, items: [{ price: 120, quantity: 2, name: 'Paneer roll' }], restaurantId: w.restaurant.id }, { 'idempotency-key': key });
  assert.deepEqual([aliased.statusCode, aliased.json().id], [201, id]);
  refused(await w.create({ items: [{ name: 'Other', qty: 1, price: 10 }] }, key), 409, 'IDEMPOTENCY_KEY_REUSED');
  assert.notEqual((await w.create({}, key, w.stranger)).json().id, id);
});

test('the hash ignores key order and aliases, but not values', () => {
  const hash = (body) => { normalise(body); return hashBody(body); };
  const base = hash({ restaurant_id: 'r', items: [{ menu_item_id: '7', qty: 1 }], drop: { lat: 1, lng: 2 } });
  for (const alias of ['delivery_location', 'delivery', 'dropoff', 'location']) {
    assert.equal(hash({ [alias]: { lng: 2, lat: 1 }, items: [{ quantity: 1, item_id: 7 }], restaurantId: 'r' }), base);
  }
  assert.notEqual(hash({ restaurant_id: 'r', items: [{ menu_item_id: '7', qty: 2 }], drop: { lat: 1, lng: 2 } }), base);
  for (const odd of [undefined, null, [], 'x', { items: null }, { items: [null, 1] }]) assert.doesNotThrow(() => normalise(odd));
});

test('prices: menu wins, a client cannot choose one, paise are exact', () => {
  const menu = [{ id: 'a', name: 'Dosa', price_paise: 9000 }];
  const total = (item, isTest) => priceItems([item], menu, isTest).total;
  assert.equal(total({ menu_item_id: 'A', qty: 2, price: 1 }, false), 18000);
  assert.equal(total({ name: 'Dosa', qty: 1 }, false), 9000);
  assert.throws(() => total({ name: 'Dosa', qty: 1, price: 1 }, false), { status: 400 });
  assert.throws(() => total({ menu_item_id: 'zz', qty: 1 }, false), { status: 400 });
  assert.equal(total({ name: 'Free text', qty: 3, price: 19.99 }, true), 5997);
  assert.equal(total({ name: 'Free text', qty: 1 }, true), 10000);
  assert.equal(total({ menu_item_id: 'm1', qty: 1 }, true), 10000);
  assert.throws(() => priceItems(Array(50).fill({ name: 'x', qty: 100, price: 100000 }), [], true), { status: 400 });
});

test('a real restaurant uses its menu, and one without a location takes no orders', async (t) => {
  const w = await world(t);
  await seed(w.db);
  const [kitchen] = await w.db.query("SELECT u.id, m.id AS item FROM users u JOIN menu_items m ON m.restaurant_id = u.id AND m.name = 'Paneer roll' WHERE u.email = 'restaurant@tomato.live'");
  w.beforeClose(() => w.db.query('DELETE FROM orders WHERE customer_id = $1', [w.customer.id]));
  const res = await w.create({ restaurant_id: kitchen.id, items: [{ item_id: kitchen.item, qty: 2 }] });
  assert.deepEqual([res.statusCode, res.json().total], [201, 240], res.body);
  refused(await w.create({ restaurant_id: kitchen.id }), 400, 'VALIDATION_ERROR');

  await w.db.query('UPDATE users SET lat = NULL, lng = NULL WHERE id = $1', [w.restaurant.id]);
  refused(await w.create(), 400, 'VALIDATION_ERROR');
});

test('a missing drop falls back to the customer, then the restaurant', async (t) => {
  const w = await world(t);
  const place = async (id) => (await w.db.query('SELECT lat, lng FROM users WHERE id = $1', [id]))[0];
  assert.deepEqual((await w.create({ drop: undefined })).json().drop, await place(w.customer.id));
  await w.db.query('UPDATE users SET lat = NULL, lng = NULL WHERE id = $1', [w.customer.id]);
  assert.deepEqual((await w.create({ drop: undefined })).json().drop, await place(w.restaurant.id));
});

test('bad creates are refused', async (t) => {
  const w = await world(t);
  const bad = [
    { items: [] }, { items: undefined }, { items: [null] }, { items: [{ qty: 1 }] }, { items: [{ name: 'x', qty: 0 }] }, { items: [{ name: 'x', qty: 1.5 }] },
    { items: [{ name: 'x', qty: 1, price: 0 }] }, { items: [{ name: 'x', qty: 1, price: 0.001 }] }, { items: [{ name: 'x', qty: 1, price: -5 }] },
    { drop: { lat: 91, lng: 0 } }, { drop: { lat: 1 } }, { restaurant_id: 'nope' }, { restaurant_id: `urn:uuid:${randomUUID()}` },
  ];
  for (const body of bad) refused(await w.create(body), 400, 'VALIDATION_ERROR');
  const post = (headers, token = w.customer.token) => w.send('POST', '/api/orders', token, { restaurant_id: w.restaurant.id, items }, headers);
  refused(await post({}), 400, 'IDEMPOTENCY_KEY_REQUIRED');
  refused(await post({ 'idempotency-key': 'k'.repeat(201) }), 400, 'VALIDATION_ERROR');
  refused(await post({ 'idempotency-key': 'k' }, w.restaurant.token), 403, 'FORBIDDEN');
  refused(await post({ 'idempotency-key': 'k' }, null), 401, 'UNAUTHENTICATED');
  refused(await w.create({ restaurant_id: randomUUID() }), 404, 'RESTAURANT_NOT_FOUND');
  refused(await w.create({ restaurant_id: w.customer.id }), 404, 'RESTAURANT_NOT_FOUND');
});

test('text that Postgres cannot store is a 400, not a 500', async (t) => {
  const w = await world(t);
  const { id } = (await w.create()).json();
  for (const text of ['a\u0000b', 'a\ud800b']) {
    refused(await w.create({ items: [{ name: text, qty: 1 }] }), 400, 'VALIDATION_ERROR');
    refused(await w.move(id, 'CANCELLED', w.customer, text), 400, 'VALIDATION_ERROR');
  }
  assert.equal((await w.send('GET', `/api/orders/${id}`, w.customer.token)).json().status, 'PLACED');
});

test('only the people in the order can read it', async (t) => {
  const w = await world(t);
  const id = await w.at('READY');
  const read = (who, orderId = id) => w.send('GET', `/api/orders/${orderId}`, who.token);
  for (const who of [w.customer, w.restaurant]) assert.equal((await read(who)).json().id, id);
  refused(await read(w.stranger), 403, 'FORBIDDEN');
  refused(await read(w.rider), 403, 'FORBIDDEN');
  await offer(w.db, id, w.rider.id, 'ACCEPTED');
  assert.equal((await read(w.rider)).json().rider_id, w.rider.id);
  assert.equal((await read({ token: w.app.jwt.sign({ sub: randomUUID(), role: 'admin' }) })).statusCode, 200);
  refused(await read(w.customer, randomUUID()), 404, 'ORDER_NOT_FOUND');
  refused(await read(w.customer, 'xyz'), 400, 'VALIDATION_ERROR');
});

test('the list has only your own orders, newest first, up to the limit', async (t) => {
  const w = await world(t);
  const ids = [];
  for (let i = 0; i < 3; i++) ids.unshift((await w.create()).json().id);
  await w.create({}, randomUUID(), w.stranger);
  const list = async (who, query = '') => (await w.send('GET', `/api/orders${query}`, who.token)).json().orders.map((o) => o.id);
  assert.deepEqual(await list(w.customer), ids);
  assert.deepEqual(await list(w.customer, '?limit=2'), ids.slice(0, 2));
  assert.equal((await list(w.restaurant, '?limit=50')).length, 4);
  assert.deepEqual(await list(w.rider), []);
  for (const limit of ['0', '51', 'x', '']) refused(await w.send('GET', `/api/orders?limit=${limit}`, w.customer.token), 400, 'VALIDATION_ERROR');
});

test('an unpaid order can only be cancelled, and the database agrees', async (t) => {
  const w = await world(t);
  const { id } = (await w.create()).json();
  refused(await w.move(id, 'ACCEPTED', w.restaurant), 409, 'PAYMENT_REQUIRED');
  refused(await w.move(id, 'READY', w.restaurant), 409, 'ILLEGAL_TRANSITION');
  refused(await w.move(id, 'EATEN', w.restaurant), 400, 'VALIDATION_ERROR');
  await assert.rejects(w.db.query("UPDATE orders SET status = 'ACCEPTED' WHERE id = $1", [id]), { constraint: 'kitchen_needs_payment' });
  refused(await w.move(randomUUID(), 'READY', w.restaurant), 404, 'ORDER_NOT_FOUND');
  const done = (await w.move(id, 'CANCELLED', w.customer, 'changed my mind')).json();
  assert.deepEqual([done.status, done.payment_status, done.eta_seconds, done.eta_at], ['CANCELLED', 'PENDING', null, null]);
  assert.equal(done.timeline.at(-1).reason, 'changed my mind');
  refused(await w.move(id, 'CANCELLED', w.customer), 409, 'ILLEGAL_TRANSITION');
});

test('the full path sets each time, logs who did it, and frees the rider once', async (t) => {
  const w = await world(t);
  const id = await w.at('ACCEPTED');
  const again = await w.move(id, 'ACCEPTED', w.restaurant);
  assert.deepEqual([again.statusCode, (await w.events(id)).length], [200, 2]); // the repeat adds no event
  await w.move(id, 'READY', w.restaurant);
  refused(await w.move(id, 'PICKED_UP', w.rider), 403, 'FORBIDDEN');
  await offer(w.db, id, w.rider.id, 'ACCEPTED');
  assert.equal((await w.move(id, 'PICKED_UP', w.rider)).statusCode, 200);
  assert.equal(await load(w.db, w.rider.id), 1);
  const both = await Promise.all([w.move(id, 'DELIVERED', w.rider), w.move(id, 'DELIVERED', w.rider)]);
  assert.deepEqual(both.map((r) => r.statusCode).sort(), [200, 409]);
  assert.equal(await load(w.db, w.rider.id), 0);
  const [row] = await w.db.query('SELECT created_at <= accepted_at AND accepted_at <= ready_at AND ready_at <= picked_up_at AND picked_up_at <= delivered_at AS ordered FROM orders WHERE id = $1', [id]);
  assert.equal(row.ordered, true);
  assert.deepEqual((await w.events(id)).map((e) => [e.status, e.actor_role, e.actor_id]), [
    ['PLACED', 'customer', w.customer.id], ['ACCEPTED', 'restaurant', w.restaurant.id], ['READY', 'restaurant', w.restaurant.id],
    ['PICKED_UP', 'rider', w.rider.id], ['DELIVERED', 'rider', w.rider.id]]);
});

test('READY against CANCELLED at the same moment: one change each round', async (t) => {
  const w = await world(t);
  const winners = new Set();
  for (let round = 0; round < 20; round++) {
    const id = await w.at('ACCEPTED');
    const race = [() => w.move(id, 'READY', w.restaurant), () => w.move(id, 'CANCELLED', w.customer)];
    if (round % 2) race.reverse();
    const results = await Promise.all(race.map((run) => run()));
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
    winners.add(results.find((r) => r.statusCode === 200).json().status);
    assert.equal((await w.events(id)).length, 3);
  }
  t.diagnostic(`winners seen: ${[...winners].join(', ')}`);
});

test('cancelling a READY order withdraws the offer and frees the rider', async (t) => {
  const w = await world(t);
  for (const status of ['PENDING', 'ACCEPTED']) {
    const id = await w.at('READY');
    await offer(w.db, id, w.rider.id, status);
    assert.equal((await w.move(id, 'CANCELLED', w.restaurant)).json().payment_status, 'REFUND_DUE');
    assert.equal((await w.db.query('SELECT status FROM offers WHERE order_id = $1', [id]))[0].status, 'REVOKED');
    assert.equal(await load(w.db, w.rider.id), 0);
  }
  const id = await w.at('READY'); // no offer: nothing to free
  assert.equal((await w.move(id, 'CANCELLED', w.restaurant)).statusCode, 200);
  assert.equal(await load(w.db, w.rider.id), 0);
});
