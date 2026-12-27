import { freeRiderSlot, lockOrder } from '../orders/repo.js';
import { rank } from './scoring.js';

const TRIES = 5;
const KM_PER_DEGREE = 111.32;

const NO_OPEN_OFFER = "NOT EXISTS (SELECT 1 FROM offers f WHERE f.order_id = o.id AND f.status = 'PENDING')";
const WAITING = `o.status = 'READY' AND o.rider_id IS NULL AND ${NO_OPEN_OFFER}`;

const addEvent = (client, orderId, type, riderId, data = {}) => client.query(
  "INSERT INTO order_events (order_id, type, actor_role, actor_id, data, at) VALUES ($1, $2, 'rider', $3, $4, clock_timestamp())", [orderId, type, riderId, data]);

// The rider's order when it is the only one and still at the restaurant. The planner reads it only for riders with load 1.
const HELD = `CASE WHEN r.load = 1 THEN (
  SELECT json_build_object('id', h.id, 'pickup_lat', h.pickup_lat, 'pickup_lng', h.pickup_lng, 'drop_lat', h.drop_lat, 'drop_lng', h.drop_lng)
  FROM orders h WHERE h.rider_id = r.id AND h.status = 'READY' LIMIT 1) END`;

export async function findWaiting(client, orderId) {
  const [order] = await client.query(`SELECT o.restaurant_id, o.pickup_lat AS lat, o.pickup_lng AS lng FROM orders o WHERE o.id = $1 AND ${WAITING}`, [orderId]);
  return order;
}

// The box is a little larger than the circle. The dispatch job measures exactly.
export async function waitingNear(client, { lat, lng }, km, limit) {
  const north = km / KM_PER_DEGREE;
  const east = north / Math.max(0.01, Math.cos(lat * Math.PI / 180));
  const rows = await client.query(`
    SELECT o.id FROM orders o
    WHERE ${WAITING} AND o.pickup_lat BETWEEN $1 AND $2 AND o.pickup_lng BETWEEN $3 AND $4
    ORDER BY o.ready_at LIMIT $5`, [lat - north, lat + north, lng - east, lng + east, limit]);
  return rows.map((row) => row.id);
}

export const waitingByRestaurant = (client, limit) => client.query(`
  SELECT o.restaurant_id, u.lat, u.lng, count(*)::int AS waiting FROM orders o JOIN users u ON u.id = o.restaurant_id
  WHERE ${WAITING} GROUP BY o.restaurant_id, u.lat, u.lng ORDER BY waiting DESC LIMIT $1`, [limit]);

export async function oldestWaiting(client, restaurantIds, limit) {
  const rows = await client.query(`SELECT o.id FROM orders o WHERE ${WAITING} AND o.restaurant_id = ANY($1::uuid[]) ORDER BY o.ready_at LIMIT $2`, [restaurantIds, limit]);
  return rows.map((row) => row.id);
}

// Rider id -> room for more orders. Full riders are left out.
export async function freeSlots(client, riderIds) {
  const rows = await client.query('SELECT id, capacity - load AS free FROM riders WHERE id = ANY($1::uuid[]) AND load < capacity', [riderIds]);
  return new Map(rows.map((row) => [row.id, row.free]));
}

async function reserveFirst(client, ranked) {
  for (const rider of ranked.slice(0, TRIES)) {
    const [reserved] = await client.query('UPDATE riders SET load = load + 1 WHERE id = $1 AND load < capacity RETURNING id', [rider.id]);
    if (reserved) return rider;
  }
}

// Transaction A of dispatch.sql. near is [{ id, distanceM }] from Redis. batchPickupM is how far apart two pickups of one trip may be, 0 for no batching.
// freshOnly leaves out riders who already let this order pass, so that a wider search gets its turn.
// outcome: OFFERED, CLOSED (nothing to do for this order), FULL (nobody has room), or BUSY (others took the room first).
export const offerOrder = (db, orderId, near, { ttlSeconds, batchPickupM, freshOnly }) => db.tx(async (client) => {
  const order = await lockOrder(client, orderId);
  if (order?.status !== 'READY' || order.rider_id) return { outcome: 'CLOSED' };
  // Its own statement: only a query that starts after the lock sees what the last holder committed.
  if ((await client.query("SELECT 1 FROM offers WHERE order_id = $1 AND status = 'PENDING'", [orderId])).length) return { outcome: 'CLOSED' };
  const free = await client.query(`
    SELECT r.id, c.distance_m, u.eval_batch,
           (SELECT count(*)::int FROM offers f WHERE f.order_id = $1 AND f.rider_id = r.id) AS past_offers,
           ${batchPickupM ? HELD : 'NULL'} AS held
    FROM unnest($2::uuid[], $3::int[]) AS c(id, distance_m) JOIN riders r ON r.id = c.id JOIN users u ON u.id = r.id
    WHERE r.load < r.capacity`, [orderId, near.map((rider) => rider.id), near.map((rider) => rider.distanceM)]);
  const candidates = freshOnly ? free.filter((rider) => !rider.past_offers) : free;
  if (!candidates.length) return { outcome: 'FULL' };
  const rider = await reserveFirst(client, rank(candidates, order, { batchPickupM }));
  if (!rider) return { outcome: 'BUSY' };
  const [offer] = await client.query(`
    INSERT INTO offers (order_id, rider_id, distance_m, expires_at, batch) VALUES ($1, $2, $3, now() + make_interval(secs => $4), $5)
    RETURNING id, order_id, rider_id, expires_at`, [orderId, rider.id, rider.distance_m, ttlSeconds, rider.batch]);
  await addEvent(client, orderId, 'OFFERED', rider.id, rider.batch ? { batch: rider.batch } : {});
  return { outcome: 'OFFERED', offer };
});

export async function findOffer(client, id) {
  const [offer] = await client.query('SELECT order_id, rider_id, status, expires_at <= now() AS late FROM offers WHERE id = $1', [id]);
  return offer;
}

// Transaction B. Returns the assigned order. Nothing: the offer or the order was no longer open, and nothing changed.
export const acceptOffer = (db, { id, order_id, rider_id }) => db.tx(async (client) => {
  await lockOrder(client, order_id);
  // One statement, so an order that is not free leaves the offer alone too.
  const [assigned] = await client.query(`
    WITH accepted AS (
      UPDATE offers SET status = 'ACCEPTED', resolved_at = now()
      WHERE id = $1 AND status = 'PENDING' AND expires_at > now()
        AND EXISTS (SELECT 1 FROM orders WHERE id = $2 AND status = 'READY' AND rider_id IS NULL)
      RETURNING order_id
    )
    UPDATE orders SET rider_id = $3, assigned_at = clock_timestamp() FROM accepted WHERE orders.id = accepted.order_id RETURNING orders.*`, [id, order_id, rider_id]);
  if (assigned) await addEvent(client, order_id, 'ASSIGNED', rider_id);
  return assigned;
});

const CLOSINGS = Object.freeze({
  EXPIRED: { when: 'expires_at <= now()', event: 'OFFER_EXPIRED' },
  DECLINED: { when: 'expires_at > now()', event: 'OFFER_DECLINED' },
});

// Transaction C, for an offer that ran out or was declined. Returns the freed rider, or nothing if the offer was not open.
export const closeOffer = (db, { id, order_id }, status) => db.tx(async (client) => {
  await lockOrder(client, order_id);
  const { when, event } = CLOSINGS[status];
  const [closed] = await client.query(`
    UPDATE offers SET status = $2, resolved_at = now() WHERE id = $1 AND status = 'PENDING' AND ${when} RETURNING rider_id`, [id, status]);
  if (!closed) return undefined;
  await freeRiderSlot(client, closed.rider_id);
  await addEvent(client, order_id, event, closed.rider_id);
  return closed.rider_id;
});

// SKIP LOCKED: an order somebody is working on right now does not need the sweeper, and two sweepers do not wait for each other.
export const overdueOffers = (client, limit) => client.query(`
  SELECT f.id, f.order_id FROM offers f JOIN orders o ON o.id = f.order_id
  WHERE f.status = 'PENDING' AND f.expires_at <= now()
  ORDER BY f.expires_at LIMIT $1 FOR UPDATE OF o SKIP LOCKED`, [limit]);

// Random, so many orders that nobody can serve do not hide a new one behind the limit.
export async function lostOrders(client, limit) {
  const rows = await client.query(`SELECT o.id FROM orders o WHERE ${WAITING} ORDER BY random() LIMIT $1 FOR UPDATE SKIP LOCKED`, [limit]);
  return rows.map((row) => row.id);
}

export async function hasOpenOffers(client) {
  const [row] = await client.query("SELECT EXISTS (SELECT 1 FROM offers WHERE status = 'PENDING') AS open");
  return row.open;
}
