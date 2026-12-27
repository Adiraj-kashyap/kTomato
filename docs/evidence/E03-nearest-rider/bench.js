import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { compare } from '../../../scripts/compare.js';
import { createDb } from '../../../src/db/pool.js';
import { findNear, recordLocation } from '../../../src/modules/riders/location.js';
import { keys } from '../../../src/redis.js';
import { testConfig } from '../../../test/helpers.js';

const config = testConfig(); // refuses anything but localhost
const db = createDb(config);
const redis = new Redis(config.redisUrl, { keyPrefix: 'bench:e03:' });
const RADIUS_KM = 3;
const LIMIT = 10;
const now = Date.now();
// 2,000 riders over a city about 20 km wide. One in five has gone silent.
const spread = () => (Math.random() - 0.5) * 0.18;
const riders = Array.from({ length: 2000 }, (_, i) => ({ id: randomUUID(), lat: 12.97 + spread(), lng: 80.22 + spread(), silent: i % 5 === 0 }));
const shops = Array.from({ length: 200 }, () => ({ lat: 12.97 + spread(), lng: 80.22 + spread() }));

await recordLocation(redis, riders.filter((r) => r.silent), now - 120_000);
await recordLocation(redis, riders.filter((r) => !r.silent), now);
await db.query('CREATE TABLE bench_e03 (id uuid PRIMARY KEY, lat float8 NOT NULL, lng float8 NOT NULL, seen timestamptz NOT NULL)');
await db.query(`INSERT INTO bench_e03 SELECT id, lat, lng, to_timestamp($2 / 1000.0) - CASE WHEN silent THEN interval '120 s' ELSE interval '0 s' END
  FROM json_to_recordset($1::json) AS x(id uuid, lat float8, lng float8, silent boolean)`, [JSON.stringify(riders), now]);
await db.query('CREATE INDEX ON bench_e03 (lat, lng)');
await db.query('ANALYZE bench_e03');

// The box lets Postgres use the index, so it does not work out the distance to every rider.
const NEAREST = `
  SELECT id, m AS "distanceM" FROM (
    SELECT id, 2 * 6372797.56 * asin(sqrt(sin(radians(lat - $1) / 2) ^ 2
      + cos(radians($1)) * cos(radians(lat)) * sin(radians(lng - $2) / 2) ^ 2)) AS m
    FROM bench_e03
    WHERE lat BETWEEN $1 - $3 / 111.0 AND $1 + $3 / 111.0
      AND lng BETWEEN $2 - $3 / (111.0 * cos(radians($1))) AND $2 + $3 / (111.0 * cos(radians($1)))
      AND seen >= to_timestamp($5 / 1000.0) - interval '60 s') near
  WHERE m <= $3 * 1000 ORDER BY m LIMIT $4`;

const variants = {
  redis: (i) => findNear(redis, shops[i % shops.length], RADIUS_KM, LIMIT, now),
  postgres: (i) => { const { lat, lng } = shops[i % shops.length]; return db.query(NEAREST, [lat, lng, RADIUS_KM, LIMIT, now]); },
};

try {
  for (let i = 0; i < shops.length; i++) { // both must give the same answer, or the times mean nothing
    const [a, b] = [await variants.redis(i), await variants.postgres(i)];
    assert.equal(a.length, b.length);
    a.forEach((rider, k) => assert.ok(Math.abs(rider.distanceM - b[k].distanceM) <= 3, `${rider.distanceM} and ${b[k].distanceM}`));
  }
  const run = await compare({ dir: import.meta.dirname, where: 'laptop, Docker', inUse: 'redis', variants });
  console.log(run.ms, 'winner:', run.winner ?? 'none', run.p95ByRound);
} finally {
  await db.query('DROP TABLE bench_e03');
  await redis.del(keys.geo, keys.seen, ...riders.map((r) => keys.riderLocation(r.id)));
  redis.disconnect();
  await db.close();
}
