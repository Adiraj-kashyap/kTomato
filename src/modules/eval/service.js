import { randomUUID } from 'node:crypto';
import { insertUsers } from '../auth/repo.js';
import { recordLocation } from '../riders/location.js';

const METRES_PER_DEGREE = 111_320;

// The square root spreads points evenly over the circle. Without it they crowd the centre.
export function randomPointNear({ lat, lng }, radiusM = 1000) {
  const degrees = (radiusM * Math.sqrt(Math.random())) / METRES_PER_DEGREE;
  const angle = 2 * Math.PI * Math.random();
  const newLat = lat + degrees * Math.cos(angle);
  const newLng = lng + (degrees * Math.sin(angle)) / Math.cos((lat * Math.PI) / 180);
  return { lat: Math.max(-90, Math.min(90, newLat)), lng: (((newLng % 360) + 540) % 360) - 180 };
}

export async function createActors({ db, redis }, { riders, restaurants, customers, near, rider_capacity: capacity }) {
  const batch = randomUUID();
  const make = (role, count) => Array.from({ length: count }, (_, i) => ({
    id: randomUUID(), role, name: `Test ${role} ${i + 1}`, ...randomPointNear(near), eval_batch: batch, capacity,
  }));
  const actors = { riders: make('rider', riders), restaurants: make('restaurant', restaurants), customers: make('customer', customers) };
  await insertUsers(db, Object.values(actors).flat());
  await recordLocation(redis.commands, actors.riders);
  return actors;
}
