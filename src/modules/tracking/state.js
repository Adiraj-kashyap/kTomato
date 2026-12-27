import { afterCommit } from '../../lib/afterCommit.js';
import { positionsOf } from '../riders/location.js';
import { eta } from './eta.js';

export const isFinished = ({ status }) => status === 'DELIVERED' || status === 'CANCELLED';

// Orders only move forward, so a message or a cached copy with a lower stage is old news.
const STAGES = { PLACED: 0, ACCEPTED: 1, READY: 2, PICKED_UP: 4, DELIVERED: 5, CANCELLED: 5 };
export const stageOf = (status, hasRider) => (status === 'READY' && hasRider ? 3 : STAGES[status]);

// Map of order id to its rider's position. Finished orders are left out: the customer must not follow the rider home.
// Without Redis the map is empty, and the ETA is computed without a position.
export async function livePositions(redis, orders) {
  const moving = orders.filter((order) => order.rider_id && !isFinished(order));
  let positions = [];
  if (moving.length) await afterCommit(async () => { positions = await positionsOf(redis, moving.map((order) => order.rider_id)); });
  return new Map(moving.map((order, i) => [order.id, positions[i] ?? null]));
}

export function toMessage(type, order, position, now = Date.now()) {
  const seconds = eta({ order, rider: position, now });
  return {
    type,
    order_id: order.id,
    status: order.status,
    rider: order.rider_id ? { id: order.rider_id, lat: position?.lat ?? null, lng: position?.lng ?? null } : null,
    eta_seconds: seconds,
    eta_at: seconds === null ? null : new Date(now + seconds * 1000).toISOString(),
    at: new Date(now).toISOString(),
  };
}
