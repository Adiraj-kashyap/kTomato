import { keys } from '../../redis.js';

const MAX_GEO_LAT = 85.05112878; // Redis refuses positions closer to the poles
const POSITION_TTL_S = 3600;

export async function recordLocation(redis, riders, now = Date.now()) {
  if (!riders.length) return;
  const pipeline = redis.pipeline();
  pipeline.geoadd(keys.geo, ...riders.flatMap(({ id, lat, lng }) => [lng, Math.max(-MAX_GEO_LAT, Math.min(MAX_GEO_LAT, lat)), id]));
  pipeline.zadd(keys.seen, ...riders.flatMap(({ id }) => [now, id]));
  for (const { id, lat, lng } of riders) {
    pipeline.hset(keys.riderLocation(id), { lat, lng, ts: now });
    pipeline.expire(keys.riderLocation(id), POSITION_TTL_S);
  }
  // exec() resolves even when a command in it failed.
  const failed = (await pipeline.exec()).find(([err]) => err);
  if (failed) throw failed[0];
}
