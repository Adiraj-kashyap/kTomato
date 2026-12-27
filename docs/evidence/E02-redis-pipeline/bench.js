import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { compare } from '../../../scripts/compare.js';
import { distanceM } from '../../../src/lib/geo.js';
import { recordLocation } from '../../../src/modules/riders/location.js';
import { keys } from '../../../src/redis.js';
import { testConfig } from '../../../test/helpers.js';

const redis = new Redis(testConfig().redisUrl, { keyPrefix: 'bench:e02:' }); // testConfig refuses anything but localhost
const riders = Array.from({ length: 2000 }, randomUUID);
const position = (i) => ({ id: riders[i % riders.length], lat: 12.97 + (i % 100) / 1e5, lng: 80.22 });
await recordLocation(redis, riders.map((id) => ({ id, lat: 12.97, lng: 80.22 })));

// Without a script the previous ping must come back to Node first, to work out the speed.
async function nextSpeed({ id, lat, lng }, now) {
  const [oldLat, oldLng, ts, , speed] = await redis.hmget(keys.riderLocation(id), 'lat', 'lng', 'ts', 'client_ts', 'speed');
  const kmh = distanceM({ lat: Number(oldLat), lng: Number(oldLng) }, { lat, lng }) * 3600 / Math.max(1, now - ts);
  return kmh > 100 ? Number(speed ?? 5) : Math.max(5, Math.min(45, speed ? 0.7 * speed + 0.3 * kmh : kmh));
}

async function readThenPipeline(i) {
  const p = position(i);
  const now = Date.now();
  const speed = await nextSpeed(p, now);
  await redis.pipeline()
    .geoadd(keys.geo, p.lng, p.lat, p.id)
    .zadd(keys.seen, now, p.id)
    .hset(keys.riderLocation(p.id), { lat: p.lat, lng: p.lng, ts: now, speed })
    .expire(keys.riderLocation(p.id), 3600)
    .smembers(keys.riderOrders(p.id))
    .exec();
}

async function oneByOne(i) {
  const p = position(i);
  const now = Date.now();
  const speed = await nextSpeed(p, now);
  await redis.geoadd(keys.geo, p.lng, p.lat, p.id);
  await redis.zadd(keys.seen, now, p.id);
  await redis.hset(keys.riderLocation(p.id), { lat: p.lat, lng: p.lng, ts: now, speed });
  await redis.expire(keys.riderLocation(p.id), 3600);
  await redis.smembers(keys.riderOrders(p.id));
}

try {
  const run = await compare({
    dir: import.meta.dirname, where: 'laptop, Docker', inUse: 'script_1_trip',
    variants: {
      script_1_trip: (i) => recordLocation(redis, [position(i)]),
      read_then_pipeline_2_trips: readThenPipeline,
      one_by_one_6_trips: oneByOne,
    },
  });
  console.log(run.ms, 'winner:', run.winner ?? 'none', run.p95ByRound);
} finally {
  await redis.del(keys.geo, keys.seen, ...riders.map(keys.riderLocation));
  redis.disconnect();
}
