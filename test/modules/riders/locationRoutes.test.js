import { test } from 'node:test';
import assert from 'node:assert/strict';
import { percentile } from '../../../scripts/compare.js';
import { keys } from '../../../src/redis.js';
import { bearer, createActors, testApp } from '../../helpers.js';

const here = { lat: 12.97, lng: 80.22 };
const ping = (app, rider, payload, token = rider.token) =>
  app.inject({ method: 'POST', url: `/api/riders/${rider.id}/location`, headers: token ? bearer(token) : {}, payload });

test('a ping is stored without touching Postgres, by either field name', async (t) => {
  const { app, db, redis } = await testApp(t);
  const { riders: [rider] } = await createActors(app, { riders: 1 });
  const query = t.mock.method(db, 'query');
  const stored = () => redis.commands.hmget(keys.riderLocation(rider.id), 'lat', 'lng');

  const res = await ping(app, rider, here);
  assert.deepEqual([res.statusCode, res.json()], [200, { ok: true }]);
  assert.deepEqual(await stored(), ['12.97', '80.22']);
  assert.equal((await ping(app, rider, { latitude: 0, longitude: -0.5 })).statusCode, 200);
  assert.deepEqual(await stored(), ['0', '-0.5']);
  assert.equal(query.mock.callCount(), 0);
});

test('a ts that is not a time is ignored, whatever its type', async (t) => {
  const { app } = await testApp(t);
  const { riders: [rider] } = await createActors(app, { riders: 1 });
  for (const ts of [{ toString: 1, valueOf: 1 }, {}, [], null, true, 'x', '']) {
    assert.equal((await ping(app, rider, { ...here, ts })).statusCode, 200, JSON.stringify(ts));
  }
});

test('bad coordinates are 400, the edges of the world are not', async (t) => {
  const { app } = await testApp(t);
  const { riders: [rider] } = await createActors(app, { riders: 1 });
  for (const body of [undefined, {}, [], { lat: 1 }, { lng: 1 }, { lat: 1, longitude: 1 }, { ...here, lat: '12.97' }, { ...here, lng: null }, { ...here, lat: 90.1 }, { ...here, lat: -90.1 }, { ...here, lng: 180.1 }, { ...here, lng: -180.1 }]) {
    const res = await ping(app, rider, body);
    assert.deepEqual([res.statusCode, res.json().error?.code], [400, 'VALIDATION_ERROR'], JSON.stringify(body));
  }
  for (const body of [{ lat: 90, lng: 180 }, { lat: -90, lng: -180 }]) assert.equal((await ping(app, rider, body)).statusCode, 200);
});

test('ts orders pings, and an unreadable ts does no harm', async (t) => {
  const { app, redis } = await testApp(t);
  const { riders: [rider] } = await createActors(app, { riders: 1 });
  const lat = async () => Number(await redis.commands.hget(keys.riderLocation(rider.id), 'lat'));
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  await ping(app, rider, { ...here, ts: ago(1000) });
  assert.equal((await ping(app, rider, { ...here, lat: 13, ts: ago(9000) })).statusCode, 200);
  assert.equal(await lat(), 12.97);
  for (const ts of ['yesterday', null, {}, 1e300]) assert.equal((await ping(app, rider, { ...here, lat: 13, ts })).statusCode, 200);
  assert.equal(await lat(), 13);
});

test('only the rider may move the rider', async (t) => {
  const { app } = await testApp(t);
  const { riders: [rider, other], customers: [customer] } = await createActors(app, { riders: 2, customers: 1 });
  assert.equal((await ping(app, rider, here, null)).statusCode, 401);
  assert.equal((await ping(app, rider, here, other.token)).statusCode, 403);
  assert.equal((await ping(app, rider, here, customer.token)).statusCode, 403);
  assert.equal((await ping(app, customer, here)).statusCode, 403); // the right id, the wrong role
});

test('an admin cannot store an id that Postgres cannot read, or a second copy of a rider', async (t) => {
  const { app, redis } = await testApp(t);
  const { riders: [rider] } = await createActors(app, { riders: 1 });
  const admin = app.jwt.sign({ sub: rider.id, role: 'admin' });
  assert.equal((await ping(app, { id: `urn:uuid:${rider.id}` }, here, admin)).statusCode, 400);
  assert.equal((await ping(app, { id: rider.id.toUpperCase() }, { ...here, lat: 13 }, admin)).statusCode, 200);
  assert.equal(await redis.commands.hget(keys.riderLocation(rider.id), 'lat'), '13');
  assert.equal(await redis.commands.zscore(keys.seen, rider.id.toUpperCase()), null);
});

test('500 pings at once all succeed', async (t) => {
  const { app } = await testApp(t);
  const { riders } = await createActors(app, { riders: 500 });
  const results = await Promise.all(riders.map((rider) => ping(app, rider, here)));
  assert.ok(results.every((res) => res.statusCode === 200));
});

// Paced like real traffic. All at once would measure the queue, not the request.
// Prints the time for the log and does not assert it, because a busy laptop would fail the gate.
test('500 pings at 400 a second all succeed, with the time measured', async (t) => {
  const { app } = await testApp(t);
  const times = [];
  app.addHook('onResponse', async (req, reply) => { if (req.url.endsWith('/location')) times.push(reply.elapsedTime); });
  const { riders } = await createActors(app, { riders: 500 });
  const codes = await Promise.all(riders.map(async (rider, i) => {
    await new Promise((done) => setTimeout(done, 200 + i * 2.5));
    return (await ping(app, rider, here)).statusCode;
  }));
  assert.ok(codes.every((code) => code === 200));
  t.diagnostic(`ping ms: p50 ${percentile(times, 0.5).toFixed(2)}, p95 ${percentile(times, 0.95).toFixed(2)}`);
});

test('Redis down: a clean 500', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { app } = await testApp(t);
  const { riders: [rider] } = await createActors(app, { riders: 1 });
  const { app: broken } = await testApp(t, { redisUrl: 'redis://127.0.0.1:1' });
  const res = await ping(broken, rider, here);
  assert.deepEqual([res.statusCode, res.json().error.code], [500, 'INTERNAL']);
});
