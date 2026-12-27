import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distanceM } from '../../../src/lib/geo.js';
import { randomPointNear } from '../../../src/modules/eval/service.js';
import { keys } from '../../../src/redis.js';
import { createActors, testApp } from '../../helpers.js';

const near = { lat: 12.97, lng: 80.22 };

test('actors have the exact shape, one batch, and riders are online nearby', async (t) => {
  const { app, db, redis } = await testApp(t);
  const before = Date.now();
  const actors = await createActors(app, { riders: 2, restaurants: 1, customers: 1, rider_capacity: 3 });
  assert.deepEqual(Object.keys(actors), ['riders', 'restaurants', 'customers']);
  assert.deepEqual(actors.riders.map((r) => Object.keys(r).join()), ['id,token,capacity', 'id,token,capacity']);
  assert.equal(Object.keys(actors.customers[0]).join(), 'id,token');
  assert.equal(actors.riders[0].capacity, 3);

  const ids = Object.values(actors).flat().map((a) => a.id);
  const [saved] = await db.query('SELECT count(*)::int AS users, count(DISTINCT eval_batch)::int AS batches, count(eval_batch)::int AS tagged FROM users WHERE id = ANY($1)', [ids]);
  assert.deepEqual(saved, { users: 4, batches: 1, tagged: 4 });

  const { id } = actors.riders[0];
  assert.ok(Number(await redis.commands.zscore(keys.seen, id)) >= before);
  const stored = await redis.commands.hgetall(keys.riderLocation(id));
  assert.ok(distanceM(near, { lat: Number(stored.lat), lng: Number(stored.lng) }) <= 1000);
  const [[lng, lat]] = await redis.commands.geopos(keys.geo, id);
  assert.ok(distanceM(near, { lat: Number(lat), lng: Number(lng) }) <= 1001); // geo hashes round by under a metre
});

test('missing counts are 0, capacity defaults to 2', async (t) => {
  const { app } = await testApp(t);
  assert.deepEqual(await createActors(app), { riders: [], restaurants: [], customers: [] });
  assert.equal((await createActors(app, { riders: 1 })).riders[0].capacity, 2);
});

test('500 riders cost one Postgres statement and one Redis pipeline', async (t) => {
  const { app, db, redis } = await testApp(t);
  const query = t.mock.method(db, 'query');
  const pipeline = t.mock.method(redis.commands, 'pipeline');
  const { riders } = await createActors(app, { riders: 500 });
  assert.equal(new Set(riders.map((r) => r.id)).size, 500);
  assert.deepEqual([query.mock.callCount(), pipeline.mock.callCount()], [1, 1]);
});

test('points stay valid at the poles and the date line', () => {
  for (const point of [near, { lat: 90, lng: 0 }, { lat: -90, lng: 180 }, { lat: 0, lng: 180 }, { lat: 0, lng: -180 }]) {
    for (let i = 0; i < 200; i++) {
      const p = randomPointNear(point);
      assert.ok(Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180);
      assert.ok(distanceM(point, p) <= 1001, JSON.stringify([point, p]));
    }
  }
});

test('riders can be placed at a pole', async (t) => {
  const { app } = await testApp(t);
  assert.equal((await createActors(app, { riders: 1, near: { lat: 90, lng: 0 } })).riders.length, 1);
});

test('bad input is 400, and a disabled hook is a plain 404', async (t) => {
  const { app } = await testApp(t);
  const send = (target, payload) => target.inject({ method: 'POST', url: '/api/eval/actors', payload });
  for (const over of [{ riders: -1 }, { riders: 501 }, { riders: '5' }, { riders: 1.5 }, { rider_capacity: 0 }, { near: { lat: 999, lng: 0 } }, { near: undefined }]) {
    assert.equal((await send(app, { near, ...over })).statusCode, 400, JSON.stringify(over));
  }
  const { app: closed } = await testApp(t, { evalEnabled: false });
  const res = await send(closed, { near });
  assert.deepEqual([res.statusCode, res.json().error.code], [404, 'NOT_FOUND']);
});

test('Redis down: a clean 500', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { app } = await testApp(t, { redisUrl: 'redis://127.0.0.1:1' });
  const res = await app.inject({ method: 'POST', url: '/api/eval/actors', payload: { riders: 1, near } });
  assert.deepEqual([res.statusCode, res.json().error.code], [500, 'INTERNAL']);
});
