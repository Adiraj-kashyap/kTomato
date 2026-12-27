import { distanceM } from '../../lib/geo.js';
import { HANDOVER, travel } from '../tracking/eta.js';

export const BATCH_PICKUP_M = 500;
export const SURGE_BATCH_PICKUP_M = 1000;
const MIN_SAVING = 0.2;
const MAX_DELAY_S = 6 * 60;

const pickupOf = (o) => ({ lat: o.pickup_lat, lng: o.pickup_lng });
const dropOf = (o) => ({ lat: o.drop_lat, lng: o.drop_lng });
const total = (measure, stops) => stops.slice(1).reduce((sum, stop, i) => sum + measure(stops[i], stop), 0);

// Metres saved when one rider carries both orders, or null when that is not worth it.
// The way to the first pickup is the same either way, so it is not counted.
export function batchScore(held, order, maxPickupM = BATCH_PICKUP_M) {
  const [pickupA, dropA, pickupB, dropB] = [pickupOf(held), dropOf(held), pickupOf(order), dropOf(order)];
  if (distanceM(pickupA, pickupB) > maxPickupM) return null;
  const separate = distanceM(pickupA, dropA) + distanceM(pickupB, dropB);
  const direct = travel(pickupA, dropA);
  const trips = [
    { untilA: [pickupA, pickupB, dropA], whole: [pickupA, pickupB, dropA, dropB] },
    { untilA: [pickupA, pickupB, dropB, dropA], whole: [pickupA, pickupB, dropB, dropA] },
  ].filter(({ untilA }) => HANDOVER + total(travel, untilA) - direct < MAX_DELAY_S);
  const saved = separate - Math.min(...trips.map(({ whole }) => total(distanceM, whole)));
  return saved > 0 && saved >= MIN_SAVING * separate ? Math.round(saved) : null;
}

// Best rider first. A candidate is { id, distance_m, eval_batch, past_offers, held }.
// held is the rider's only order, if it is not picked up yet. Adds batch, which is null without a good match.
export function rank(candidates, order, { batchPickupM } = {}) {
  // Test batches do not steal each other's riders. Real orders have no batch.
  const stranger = (c) => Number(order.eval_batch !== null && c.eval_batch !== order.eval_batch);
  const saved = (c) => c.batch?.saved_m ?? 0;
  return candidates.map((c) => {
    const saved_m = c.held ? batchScore(c.held, order, batchPickupM) : null;
    return { ...c, batch: saved_m === null ? null : { with_order_id: c.held.id, saved_m } };
  }).sort((a, b) =>
    stranger(a) - stranger(b) || a.past_offers - b.past_offers || saved(b) - saved(a) || a.distance_m - b.distance_m);
}
