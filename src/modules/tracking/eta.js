import { distanceM } from '../../lib/geo.js';

const ROAD_FACTOR = 1.4;
const DEFAULT_KMH = 22;
const MIN_KMH = 5; // A rider standing still would otherwise never arrive.
const FIND_RIDER = 180;
export const HANDOVER = 120;
const AT_DOOR = 60; // Also keeps the ETA above the 30 s minimum.
const OVERDUE_PREP = 300;

export const travel = (from, to, kmh) =>
  distanceM(from, to) * ROAD_FACTOR / (Math.max(MIN_KMH, kmh ?? DEFAULT_KMH) / 3.6);

function prepLeft(order, now) {
  const total = order.prep_minutes * 60;
  if (!order.accepted_at) return total;
  const left = total - (now - order.accepted_at) / 1000;
  return left > 0 ? left : OVERDUE_PREP;
}

export function eta({ order, rider, now }) {
  if (order.status === 'DELIVERED' || order.status === 'CANCELLED') return null;
  const pickup = { lat: order.pickup_lat, lng: order.pickup_lng };
  const drop = { lat: order.drop_lat, lng: order.drop_lng };

  if (order.status === 'PICKED_UP') {
    // With no known position, the restaurant is the last place the rider was seen.
    return Math.round(travel(rider ?? pickup, drop, rider?.speedKmh) + AT_DOOR);
  }
  // The rider's speed now says nothing about a trip that has not started, so it uses the default.
  const afterRiderArrives = HANDOVER + travel(pickup, drop);
  if (order.status === 'READY') {
    const toPickup = order.rider_id && rider ? travel(rider, pickup, rider.speedKmh) : FIND_RIDER;
    return Math.round(toPickup + afterRiderArrives);
  }
  return Math.round(prepLeft(order, now) + FIND_RIDER + afterRiderArrives);
}
