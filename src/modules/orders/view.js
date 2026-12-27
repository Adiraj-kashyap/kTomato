import { eta } from '../tracking/eta.js';

const iso = (time) => new Date(time).toISOString();

const riderJson = (id, position) => ({
  id, lat: position?.lat ?? null, lng: position?.lng ?? null, updated_at: position ? iso(position.seenAt) : null, online: position?.online ?? null,
});

// Needs a row from orders/repo.js, which adds the timeline. position comes from livePositions().
export function toOrderJson(row, position = null, now = Date.now()) {
  const seconds = eta({ order: row, rider: position, now });
  return {
    id: row.id,
    status: row.status,
    total: row.total_paise / 100,
    payment_status: row.payment_status,
    customer_id: row.customer_id,
    restaurant_id: row.restaurant_id,
    rider_id: row.rider_id,
    items: row.items.map(({ name, qty, price_paise }) => ({ name, qty, price: price_paise / 100 })),
    pickup: { lat: row.pickup_lat, lng: row.pickup_lng },
    drop: { lat: row.drop_lat, lng: row.drop_lng },
    rider: row.rider_id ? riderJson(row.rider_id, position) : null,
    eta_seconds: seconds,
    eta_at: seconds === null ? null : iso(now + seconds * 1000),
    created_at: iso(row.created_at),
    timeline: row.timeline.map(({ type, data, at }) => ({ type, ...data, at: iso(at) })),
  };
}
