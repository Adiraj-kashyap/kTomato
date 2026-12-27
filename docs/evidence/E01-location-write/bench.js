import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { compare } from '../../../scripts/compare.js';
import { createDb } from '../../../src/db/pool.js';
import { recordLocation } from '../../../src/modules/riders/location.js';
import { testConfig } from '../../../test/helpers.js';

const config = testConfig(); // refuses anything but localhost
const db = createDb(config);
const redis = new Redis(config.redisUrl, { keyPrefix: 'bench:e01:' });
const riders = Array.from({ length: 2000 }, randomUUID);
const position = (i) => ({ id: riders[i % riders.length], lat: 12.97 + (i % 100) / 1e5, lng: 80.22 });

await db.query('CREATE TABLE bench_e01 (id uuid PRIMARY KEY, lat float8, lng float8, speed float8, seen timestamptz)');
await db.query('CREATE TABLE bench_e01_orders (rider_id uuid, order_id uuid)');
await db.query('CREATE INDEX ON bench_e01_orders (rider_id)');
await db.query('INSERT INTO bench_e01 SELECT id, 12.97, 80.22, 20, now() FROM unnest($1::uuid[]) AS id', [riders]);
await recordLocation(redis, riders.map((id) => ({ id, lat: 12.97, lng: 80.22 })));

// The same work as recordLocation: position, last seen, smoothed speed, and the orders to notify.
const UPSERT = `
  WITH ping AS (
    INSERT INTO bench_e01 AS old (id, lat, lng, seen) VALUES ($1, $2, $3, now())
    ON CONFLICT (id) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, seen = excluded.seen,
      speed = greatest(5, least(45, 0.7 * coalesce(old.speed, 20) + 0.3 * least(100,
        111.195 * sqrt((excluded.lat - old.lat) ^ 2 + ((excluded.lng - old.lng) * cos(radians(excluded.lat))) ^ 2)
        / (greatest(0.001, extract(epoch FROM excluded.seen - old.seen)) / 3600)))))
    RETURNING speed)
  SELECT speed, ARRAY(SELECT order_id FROM bench_e01_orders WHERE rider_id = $1) AS orders FROM ping`;

try {
  const run = await compare({
    dir: import.meta.dirname, where: 'laptop, Docker', inUse: 'redis',
    variants: {
      redis: (i) => recordLocation(redis, [position(i)]),
      postgres: (i) => { const p = position(i); return db.query(UPSERT, [p.id, p.lat, p.lng]); },
    },
  });
  console.log(run.ms, 'winner:', run.winner ?? 'none', run.p95ByRound);
} finally {
  await db.query('DROP TABLE bench_e01, bench_e01_orders');
  await redis.del('geo:riders', 'riders:seen', ...riders.map((id) => `rider:${id}:loc`));
  redis.disconnect();
  await db.close();
}
