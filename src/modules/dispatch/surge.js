import { distanceM } from '../../lib/geo.js';
import { startLoop } from '../../lib/loop.js';
import { keys, run } from '../../redis.js';
import { findNear } from '../riders/location.js';
import { LAST_ATTEMPT } from './queue.js';
import { freeSlots, oldestWaiting, waitingByRestaurant } from './repo.js';

const EVERY_MS = 10_000;
const TTL_S = 30; // a stopped process must not leave an area in surge
const RADIUS_KM = 3;
const RIDERS = 1000;
const AREAS = 50;
const SURGE_ABOVE = 1.5;
const AHEAD = 20;
const BEFORE_REPAIRS = 1; // the sweeper uses 2, new orders have none and go first

// Waiting orders for each free slot around one restaurant. Areas overlap, because neighbours share the same riders.
async function measure({ db, redis }) {
  const places = await waitingByRestaurant(db, AREAS);
  if (!places.length) return [];
  const near = await Promise.all(places.map((place) => findNear(redis.commands, place, RADIUS_KM, RIDERS)));
  const slots = await freeSlots(db, [...new Set(near.flat().map((rider) => rider.id))]);
  return places.map((place, i) => {
    const waiting = places.filter((other) => distanceM(place, other) <= RADIUS_KM * 1000).reduce((sum, other) => sum + other.waiting, 0);
    const free_slots = near[i].reduce((sum, rider) => sum + (slots.get(rider.id) ?? 0), 0);
    // No free slot at all is a surge too, but has no ratio.
    const ratio = free_slots ? Math.round(waiting / free_slots * 100) / 100 : null;
    return { restaurant_id: place.restaurant_id, waiting, free_slots, ratio, surging: waiting > SURGE_ABOVE * free_slots };
  });
}

export async function updateSurge(deps) {
  const areas = await measure(deps);
  const write = deps.redis.commands.multi().del(keys.surge);
  if (areas.length) write.hset(keys.surge, Object.fromEntries(areas.map((area) => [area.restaurant_id, JSON.stringify(area)]))).expire(keys.surge, TTL_S);
  await run(write);
  const surging = areas.filter((area) => area.surging).map((area) => area.restaurant_id);
  if (surging.length) await deps.queue.dispatch(await oldestWaiting(deps.db, surging, AHEAD), { tag: 'surge', attempt: LAST_ATTEMPT, priority: BEFORE_REPAIRS });
  return areas;
}

export const readSurge = async (redis) => (await redis.hvals(keys.surge)).map((area) => JSON.parse(area));

export async function isSurging(redis, restaurantId) {
  const area = await redis.hget(keys.surge, restaurantId);
  return area !== null && JSON.parse(area).surging;
}

export const startSurge = (deps) => startLoop('surge', async () => {
  await updateSurge(deps);
  return EVERY_MS;
}, EVERY_MS);
