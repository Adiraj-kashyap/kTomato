import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { findNear, forgetSilent, positionsOf, recordLocation } from '../../../src/modules/riders/location.js';
import { createRedis, keys } from '../../../src/redis.js';
import { testConfig } from '../../helpers.js';

const T0 = Date.now();
const SECOND = 1000;
const KM = 1 / 111.195; // degrees of latitude

function open(t) {
  const redis = createRedis(testConfig());
  t.after(() => redis.close());
  return redis.commands;
}
// Every test gets its own patch of map, so riders never leak between tests.
const place = () => ({ lat: Math.random() * 100 - 50, lng: Math.random() * 300 - 150 });
const north = (point, km) => ({ lat: point.lat + km * KM, lng: point.lng });
const ids = (riders) => riders.map((r) => r.id);

test('findNear: nearest first, without silent riders, limited after the filter', async (t) => {
  const redis = open(t);
  const centre = place();
  const [near, middle, far, outside, silent] = Array.from({ length: 5 }, randomUUID);
  await recordLocation(redis, [{ id: silent, ...centre }], T0 - 61 * SECOND);
  await recordLocation(redis, [{ id: far, ...north(centre, 2) }, { id: near, ...north(centre, 0.5) }, { id: middle, ...north(centre, -1) }, { id: outside, ...north(centre, 4) }], T0);

  const found = await findNear(redis, centre, 3, 10, T0);
  assert.deepEqual(ids(found), [near, middle, far]);
  assert.ok(Math.abs(found[0].distanceM - 500) <= 5, `${found[0].distanceM} m`);
  assert.ok(Number.isInteger(found[0].distanceM)); // dispatch.sql takes int[]
  assert.deepEqual(ids(await findNear(redis, centre, 3, 1, T0)), [near]);
  assert.deepEqual(await findNear(redis, centre, 3, 10, T0 + 61 * SECOND), []);
  assert.deepEqual(await findNear(redis, place(), 0.001, 10, T0), []);
});

test('a rider is online for exactly 60 s after a ping', async (t) => {
  const redis = open(t);
  const id = randomUUID();
  const onlineAt = async (now) => (await positionsOf(redis, [id], now))[0]?.online;
  assert.equal(await onlineAt(T0), undefined);
  await recordLocation(redis, [{ id, ...place() }], T0);
  assert.equal(await onlineAt(T0 + 60 * SECOND), true);
  assert.equal(await onlineAt(T0 + 60 * SECOND + 1), false);
});

test('longitude and latitude are not swapped', async (t) => {
  const redis = open(t);
  const id = randomUUID();
  await recordLocation(redis, [{ id, lat: 12.97, lng: 151.5 }], T0); // 151.5 is no latitude
  const [[lng, lat]] = await redis.geopos(keys.geo, id);
  assert.ok(Math.abs(lng - 151.5) < 0.001 && Math.abs(lat - 12.97) < 0.001);
});

test('the poles work', async (t) => {
  const redis = open(t);
  const id = randomUUID();
  const pole = { lat: -90, lng: Math.random() * 360 - 180 };
  await recordLocation(redis, [{ id, ...pole }], T0);
  assert.ok(ids(await findNear(redis, pole, 1, 1000, T0)).includes(id));
  assert.equal(await redis.hget(keys.riderLocation(id), 'lat'), '-90');
});

test('a ping older than the stored one is ignored, a clock that runs ahead is not trusted', async (t) => {
  const redis = open(t);
  const id = randomUUID();
  const start = place();
  const ping = (km, ts, now) => recordLocation(redis, [{ id, ...north(start, km), ts }], now).then(([result]) => result);
  const at = async () => Number(await redis.hget(keys.riderLocation(id), 'lat'));

  await ping(0, T0 - 5 * SECOND, T0);
  assert.equal(await ping(0.01, T0 - 6 * SECOND, T0 + SECOND), null);
  assert.equal(await at(), start.lat);
  assert.equal(Number(await redis.zscore(keys.seen, id)), T0);

  assert.ok(await ping(0.02, T0 + 3600 * SECOND, T0 + 2 * SECOND)); // in the future: stored, its ts is not
  assert.ok(await ping(0.03, T0 - 4 * SECOND, T0 + 3 * SECOND));
  assert.equal(await at(), north(start, 0.03).lat);
  assert.ok(await ping(0.04, undefined, T0 + 4 * SECOND));
  assert.ok(await ping(0.05, T0 - 3600 * SECOND, T0 + 65 * SECOND)); // clock set back, then a minute of silence
});

test('speed is smoothed, clamped, and ignores jumps', async (t) => {
  const redis = open(t);
  const id = randomUUID();
  let point = place();
  let now = T0;
  const ride = async (kmh, seconds = 10) => {
    now += seconds * SECOND;
    const km = (kmh * seconds) / 3600;
    point = { lat: point.lat, lng: point.lng + (km * KM) / Math.cos((point.lat * Math.PI) / 180) };
    const [{ speedKmh }] = await recordLocation(redis, [{ id, ...point }], now);
    return speedKmh;
  };
  const about = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.05, `${actual} is not ${expected}`);

  const [first] = await recordLocation(redis, [{ id, ...point }], now);
  assert.equal(first.speedKmh, null);
  about(await ride(20), 20);
  about(await ride(30), 23); // 0.7 * 20 + 0.3 * 30
  about(await ride(500), 23);
  about(Number(await redis.hget(keys.riderLocation(id), 'lng')), point.lng); // the position still moved
  about(await ride(0, 0), 23); // two pings in one millisecond
  about(await ride(20, -1), 23); // the server clock was corrected
  for (let i = 0; i < 10; i++) await ride(0);
  about(await ride(0), 5);
  for (let i = 0; i < 20; i++) await ride(90);
  about(await ride(90), 45);
});

test('a ping goes to the channel of each order the rider carries, and the position expires', async (t) => {
  const clients = createRedis(testConfig());
  t.after(() => clients.close());
  const redis = clients.commands;
  const id = randomUUID();
  await redis.sadd(keys.riderOrders(id), `order-${id}`);
  await clients.subscriber.subscribe(keys.orderChannel(`order-${id}`));
  const heard = [];
  clients.subscriber.on('message', (channel, text) => heard.push(JSON.parse(text)));
  const point = { lat: 1e-7, lng: -80.123456789 };
  const [result] = await recordLocation(redis, [{ id, ...point }], T0);
  assert.deepEqual(result, { speedKmh: null, cameOnline: true });
  const [{ speedKmh }] = await recordLocation(redis, [{ id, ...point, lat: 0.0001 }], T0 + SECOND);
  for (let i = 0; heard.length < 2 && i < 100; i++) await new Promise((done) => setTimeout(done, 10));
  assert.deepEqual(heard.map((m) => m.rider), [{ id, ...point, speedKmh: null }, { id, ...point, lat: 0.0001, speedKmh }]);
  assert.ok(await redis.ttl(keys.riderLocation(id)) > 3500);
  await redis.del(keys.riderOrders(id));
});

test('the cleaner forgets riders silent for a minute and keeps the others in place', async (t) => {
  const redis = open(t);
  const [gone, kept] = [randomUUID(), randomUUID()];
  await recordLocation(redis, [{ id: gone, ...place() }], T0 - 61 * SECOND);
  await recordLocation(redis, [{ id: kept, ...place() }], T0 - 59 * SECOND);
  const before = await redis.geopos(keys.geo, kept);
  await forgetSilent(redis, T0);
  assert.deepEqual(await redis.zmscore(keys.seen, gone, kept), [null, String(T0 - 59 * SECOND)]);
  assert.deepEqual(await redis.geopos(keys.geo, gone, kept), [null, ...before]);
});
