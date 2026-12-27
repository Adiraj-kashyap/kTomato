import { keys, run } from '../../redis.js';

const MAX_GEO_LAT = 85.05112878; // Redis refuses positions closer to the poles
const POSITION_TTL_S = 3600;
const OFFLINE_MS = 60_000;

const clampLat = (lat) => Math.max(-MAX_GEO_LAT, Math.min(MAX_GEO_LAT, lat));

// A script, because the decision needs the stored ping. Reading it first would cost a second
// round trip, and two pings of one rider could overwrite each other in between.
// The distance treats the earth as flat, which is exact enough between two pings.
const PING = `
local geo, seen, loc, orders = unpack(KEYS)
local id, lat, lng, geoLat, now, ts, ttl, onlineMs, channel = unpack(ARGV)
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
-- Raw, because most orders have no viewer. The process that holds a stream works out its message.
local rider = '{"type":"location","rider":{"id":"' .. id .. '","lat":' .. lat .. ',"lng":' .. lng .. ',"speedKmh":' .. (speed or 'null') .. '}}'
for _, order in ipairs(redis.call('SMEMBERS', orders)) do redis.call('PUBLISH', channel .. order, rider) end
local cameOnline = not silent or silent > tonumber(onlineMs)
return { speed and tostring(speed) or false, cameOnline and 1 or 0 }`;

const pingArgs = ({ id, lat, lng, ts }, now) => [PING, 4, keys.geo, keys.seen, keys.riderLocation(id), keys.riderOrders(id),
  id, lat, lng, clampLat(lat), now, Number.isFinite(ts) && ts <= now ? ts : '', // a clock that runs ahead proves nothing
  POSITION_TTL_S, OFFLINE_MS, keys.orderChannel('')];
const toPing = (reply) => reply && { speedKmh: reply[0] === null ? null : Number(reply[0]), cameOnline: reply[1] === 1 };

// Also tells the viewers of the orders the rider carries. rider is { id, lat, lng, ts }, ts is the phone's clock in ms, optional.
// Returns { speedKmh, cameOnline }, or null when the ping was older than the stored one. speedKmh is null until there are two pings to compare.
// One command and no pipeline: to build one, ioredis copies every script that BullMQ defined on this client.
export const recordPing = async (redis, rider, now = Date.now()) => toPing(await redis.eval(...pingArgs(rider, now)));

// The same for many riders in one trip. One result per rider.
export async function recordLocation(redis, riders, now = Date.now()) {
  if (!riders.length) return [];
  const pipeline = redis.pipeline();
  for (const rider of riders) pipeline.eval(...pingArgs(rider, now));
  return (await run(pipeline)).map(toPing);
}

const online = (seen, now) => seen !== null && now - Number(seen) <= OFFLINE_MS;

// Filtered inside Redis: a crowded circle holds thousands of silent riders, and sending them all here would block the connection.
const NEAR = `
local found = redis.call('GEOSEARCH', KEYS[1], 'FROMLONLAT', ARGV[1], ARGV[2], 'BYRADIUS', ARGV[3], 'km', 'ASC', 'WITHDIST')
local oldest, limit, near = tonumber(ARGV[4]), tonumber(ARGV[5]), {}
for _, rider in ipairs(found) do
  if #near == limit then break end
  local seen = redis.call('ZSCORE', KEYS[2], rider[1])
  if seen and tonumber(seen) >= oldest then near[#near + 1] = rider end
end
return near`;

// Nearest first. Silent riders never use up a place of the limit.
export async function findNear(redis, { lat, lng }, radiusKm, limit, now = Date.now()) {
  const near = await redis.eval(NEAR, 2, keys.geo, keys.seen, lng, clampLat(lat), radiusKm, now - OFFLINE_MS, limit);
  return near.map(([id, km]) => ({ id, distanceM: Math.round(km * 1000) }));
}

// One result per id. Null when the rider has not been heard from for an hour.
export async function positionsOf(redis, ids, now = Date.now()) {
  const stored = await Promise.all(ids.map((id) => redis.hmget(keys.riderLocation(id), 'lat', 'lng', 'ts', 'speed')));
  return stored.map(([lat, lng, ts, speed]) => lat === null ? null : {
    lat: Number(lat), lng: Number(lng), speedKmh: speed === null ? null : Number(speed), seenAt: Number(ts), online: online(ts, now),
  });
}

export const isOnline = async (redis, id, now = Date.now()) => online(await redis.zscore(keys.seen, id), now);

export const countOnline = (redis, now = Date.now()) => redis.zcount(keys.seen, now - OFFLINE_MS, '+inf');

// Queries already ignore silent riders, but each one they must skip makes every search slower. The weights keep each position as it is
// and drop riders missing from the seen set. MULTI, so a ping in between is not lost.
export async function forgetSilent(redis, now = Date.now()) {
  await run(redis.multi()
    .zremrangebyscore(keys.seen, '-inf', `(${now - OFFLINE_MS}`)
    .zinterstore(keys.geo, 2, keys.geo, keys.seen, 'WEIGHTS', 1, 0));
}
