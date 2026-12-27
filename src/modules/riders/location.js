import { keys } from '../../redis.js';

const MAX_GEO_LAT = 85.05112878; // Redis refuses positions closer to the poles
const POSITION_TTL_S = 3600;
const OFFLINE_MS = 60_000;
const FORGET_MS = 600_000;

const clampLat = (lat) => Math.max(-MAX_GEO_LAT, Math.min(MAX_GEO_LAT, lat));

// A script, because the decision needs the stored ping. Reading it first would cost a second
// round trip, and two pings of one rider could overwrite each other in between.
// The distance treats the earth as flat, which is exact enough between two pings.
const PING = `
local geo, seen, loc, orders = unpack(KEYS)
local id, lat, lng, geoLat, now, ts, ttl, onlineMs = unpack(ARGV)
local old = redis.call('HMGET', loc, 'lat', 'lng', 'ts', 'client_ts', 'speed')
local silent = old[3] and now - old[3]
-- After a minute of silence any ping counts. Otherwise a phone whose clock was set back would stay stuck.
if ts ~= '' and old[4] and tonumber(ts) < tonumber(old[4]) and silent <= tonumber(onlineMs) then return false end

local speed = old[5]
if silent and silent > 0 then
  local north = (lat - old[1]) * 111.195
  local east = (lng - old[2]) * 111.195 * math.cos(math.rad(lat))
  local kmh = math.sqrt(north * north + east * east) / (silent / 3600000)
  if kmh <= 100 then
    speed = math.max(5, math.min(45, speed and 0.7 * speed + 0.3 * kmh or kmh))
  end
end

redis.call('GEOADD', geo, lng, geoLat, id)
redis.call('ZADD', seen, now, id)
redis.call('HSET', loc, 'lat', lat, 'lng', lng, 'ts', now)
if ts ~= '' then redis.call('HSET', loc, 'client_ts', ts) end
if speed then redis.call('HSET', loc, 'speed', speed) end
redis.call('EXPIRE', loc, ttl)
return { speed and tostring(speed) or false, redis.call('SMEMBERS', orders) }`;

// One result per rider: { speedKmh, orders }, or null when the ping was older than the stored one.
// speedKmh is null until there are two pings to compare. ts is the phone's clock in ms, optional.
export async function recordLocation(redis, riders, now = Date.now()) {
  if (!riders.length) return [];
  const pipeline = redis.pipeline();
  for (const { id, lat, lng, ts } of riders) {
    const clientTs = Number.isFinite(ts) && ts <= now ? ts : ''; // a clock that runs ahead proves nothing
    pipeline.eval(PING, 4, keys.geo, keys.seen, keys.riderLocation(id), keys.riderOrders(id),
      id, lat, lng, clampLat(lat), now, clientTs, POSITION_TTL_S, OFFLINE_MS);
  }
  // exec() resolves even when a command in it failed.
  const replies = await pipeline.exec();
  const failed = replies.find(([err]) => err);
  if (failed) throw failed[0];
  return replies.map(([, reply]) => reply && { speedKmh: reply[0] === null ? null : Number(reply[0]), orders: reply[1] });
}

const online = (seen, now) => seen !== null && now - Number(seen) <= OFFLINE_MS;

// Nearest first. The limit is applied after silent riders are dropped, so they never use up a place.
export async function findNear(redis, { lat, lng }, radiusKm, limit, now = Date.now()) {
  const found = await redis.geosearch(keys.geo, 'FROMLONLAT', lng, clampLat(lat), 'BYRADIUS', radiusKm, 'km', 'ASC', 'WITHDIST');
  if (!found.length) return [];
  const seen = await redis.zmscore(keys.seen, ...found.map(([id]) => id));
  return found
    .filter((_, i) => online(seen[i], now))
    .slice(0, limit)
    .map(([id, km]) => ({ id, distanceM: Math.round(km * 1000) }));
}

export const isOnline = async (redis, id, now = Date.now()) => online(await redis.zscore(keys.seen, id), now);

// Housekeeping only: queries already ignore silent riders. The weights keep each position as it is
// and drop riders missing from the seen set. MULTI, so a ping in between is not lost.
export async function forgetSilent(redis, now = Date.now()) {
  const replies = await redis.multi()
    .zremrangebyscore(keys.seen, '-inf', `(${now - FORGET_MS}`)
    .zinterstore(keys.geo, 2, keys.geo, keys.seen, 'WEIGHTS', 1, 0)
    .exec();
  const failed = replies.find(([err]) => err);
  if (failed) throw failed[0];
}
