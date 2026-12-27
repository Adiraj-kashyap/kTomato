import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDb } from '../src/db/pool.js';
import { startWorker } from '../src/modules/dispatch/worker.js';
import { bearer, createActors, testApp, testConfig } from './helpers.js';

// Other test files run at the same time. A worker or a sweep would take their orders, so each dispatch test file has its own database and Redis number.
export async function ownStores(number) {
  const name = `tomato_dispatch_test_${number}`;
  const { databaseUrl, redisUrl } = testConfig();
  const own = (url, path) => Object.assign(new URL(url), { pathname: path }).href;
  const db = createDb({ databaseUrl });
  await db.query(`CREATE DATABASE ${name}`).catch((err) => { if (err.code !== '42P04') throw err; });
  await db.close();
  return { databaseUrl: own(databaseUrl, `/${name}`), redisUrl: own(redisUrl, `/${number}`) };
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function until(check, what, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`timed out: ${what}`);
}

export const assertLoads = async (db) => assert.deepEqual(await db.query(`
  SELECT r.id FROM riders r LEFT JOIN offers f ON f.rider_id = r.id LEFT JOIN orders o ON o.id = f.order_id
  GROUP BY r.id, r.load
  HAVING r.load <> count(*) FILTER (WHERE f.status = 'PENDING' OR (f.status = 'ACCEPTED' AND o.status IN ('READY','PICKED_UP')))`), []);

export const worldOn = (number) => async (t, counts = {}, { worker = false, ...overrides } = {}) => {
  const parts = await testApp(t, { ...await ownStores(number), ...overrides });
  const { app, db, redis, queue, config, beforeClose } = parts;
  await db.query('TRUNCATE users CASCADE');
  await redis.commands.flushdb();
  const deps = { db, redis, queue, config };
  if (worker) {
    const running = startWorker(deps);
    beforeClose(() => running.close());
  }
  beforeClose(() => assertLoads(db));
  const actors = await createActors(app, { riders: 1, restaurants: 1, customers: 1, ...counts });
  const { restaurants: [restaurant], customers: [customer], riders } = actors;
  const post = (url, who, payload) => app.inject({ method: 'POST', url, payload, headers: bearer(who.token) });
  const move = (id, status, who = restaurant) => post(`/api/orders/${id}/status`, who, { status });
  const answer = (rider, offer, path = 'accept') => post(`/api/riders/${rider.id}/offers/${offer.id ?? offer.offer_id}/${path}`, rider);
  // Straight into READY, without a job, so a test decides when dispatch runs.
  const ready = async (km = 0) => (await db.query(`
    INSERT INTO orders (customer_id, restaurant_id, status, payment_status, items, total_paise, pickup_lat, pickup_lng, drop_lat, drop_lng, idempotency_key, request_hash, eval_batch, accepted_at, ready_at)
    SELECT $1, id, 'READY', 'PAID', '[]', 100, lat + $4, lng, 12.99, 80.24, $3, 'x', eval_batch, now(), clock_timestamp() FROM users WHERE id = $2 RETURNING id`,
  [customer.id, restaurant.id, randomUUID(), km / 111.2]))[0].id;
  const offersOf = (orderId) => db.query('SELECT * FROM offers WHERE order_id = $1 ORDER BY created_at', [orderId]);
  const liveOffer = (orderId) => until(async () => (await offersOf(orderId)).find((f) => f.status === 'PENDING'), 'a live offer');
  const overdue = (offerId) => db.query("UPDATE offers SET expires_at = now() - interval '1 ms' WHERE id = $1", [offerId]);
  const visible = async (rider) => (await app.inject({ url: `/api/riders/${rider.id}/offers`, headers: bearer(rider.token) })).json().offers;
  const order = async (id) => (await db.query('SELECT * FROM orders WHERE id = $1', [id]))[0];
  const loads = async () => (await db.query('SELECT load FROM riders ORDER BY load')).map((r) => r.load);
  return { ...parts, deps, restaurant, customer, riders, rider: riders[0], post, move, answer, ready, offersOf, liveOffer, overdue, visible, order, loads };
};
export const refused = (res, status, code) => assert.deepEqual([res.statusCode, res.json().error?.code], [status, code], res.body);
