const WITH_TIMELINE = `
  SELECT o.*, (SELECT json_agg(json_build_object('type', e.type, 'data', e.data, 'at', e.at) ORDER BY e.id)
               FROM order_events e WHERE e.order_id = o.id) AS timeline
  FROM orders o`;

const TIME_COLUMN = Object.freeze({
  ACCEPTED: 'accepted_at', READY: 'ready_at', PICKED_UP: 'picked_up_at', DELIVERED: 'delivered_at', CANCELLED: 'cancelled_at',
});

export async function findOrder(client, id) {
  const [order] = await client.query(`${WITH_TIMELINE} WHERE o.id = $1`, [id]);
  return order;
}

export async function findByKey(client, customerId, key) {
  const [order] = await client.query(`${WITH_TIMELINE} WHERE o.customer_id = $1 AND o.idempotency_key = $2`, [customerId, key]);
  return order;
}

// column comes from the table in machine.js, never from a request.
export const listOrders = (client, column, userId, limit) =>
  client.query(`${WITH_TIMELINE} WHERE o.${column} = $1 ORDER BY o.created_at DESC LIMIT $2`, [userId, limit]);

// Everything a new order needs to know, in one round trip. No row: the restaurant does not exist.
export async function findOrderContext(client, { restaurantId, customerId, itemRefs }) {
  const [context] = await client.query(`
    SELECT r.lat, r.lng, r.eval_batch, c.id AS customer_id, c.lat AS customer_lat, c.lng AS customer_lng,
           (SELECT coalesce(json_agg(json_build_object('id', m.id, 'name', m.name, 'price_paise', m.price_paise)), '[]')
            FROM menu_items m WHERE m.restaurant_id = r.id AND (m.id::text = ANY($3) OR m.name = ANY($3))) AS menu
    FROM users r LEFT JOIN users c ON c.id = $2
    WHERE r.id = $1 AND r.role = 'restaurant'`, [restaurantId, customerId, itemRefs]);
  return context;
}

// The unique constraint decides, so parallel repeats cannot both insert. Returns nothing when the key was used before.
export async function insertOrder(client, order, actorRole) {
  const [created] = await client.query(`
    WITH created AS (
      INSERT INTO orders (customer_id, restaurant_id, items, total_paise, pickup_lat, pickup_lng, drop_lat, drop_lng, idempotency_key, request_hash, eval_batch)
      SELECT customer_id, restaurant_id, items, total_paise, pickup_lat, pickup_lng, drop_lat, drop_lng, idempotency_key, request_hash, eval_batch
      FROM json_populate_record(NULL::orders, $1)
      ON CONFLICT (customer_id, idempotency_key) DO NOTHING
      RETURNING *
    ), event AS (
      INSERT INTO order_events (order_id, type, data, actor_role, actor_id, at)
      SELECT id, 'STATUS', jsonb_build_object('status', status), $2, customer_id, created_at FROM created
      RETURNING type, data, at
    )
    SELECT created.*, (SELECT json_agg(event) FROM event) AS timeline FROM created`, [JSON.stringify(order), actorRole]);
  return created;
}

// Only what the rules need. Reading all columns costs CPU, and most of them are times.
export async function lockOrder(client, id) {
  const [order] = await client.query(`
    SELECT id, status, payment_status, customer_id, restaurant_id, rider_id, total_paise, eval_batch FROM orders WHERE id = $1 FOR UPDATE`, [id]);
  return order;
}

// Call it with the order locked and the move checked. Returns the order as findOrder does.
// A statement does not see its own insert, so the new event is added to the timeline by hand.
// clock_timestamp(), because now() is when the transaction began, which can be before the wait for the lock.
export async function moveOrder(client, { id, to, actor, reason }) {
  const time = TIME_COLUMN[to];
  const [order] = await client.query(`
    WITH moved AS (
      UPDATE orders SET status = $2, ${time} = clock_timestamp(),
             payment_status = CASE WHEN $2 = 'CANCELLED' AND payment_status = 'PAID' THEN 'REFUND_DUE' ELSE payment_status END
      WHERE id = $1 RETURNING *
    ), event AS (
      INSERT INTO order_events (order_id, type, data, actor_role, actor_id, at)
      SELECT id, 'STATUS', $3, $4, $5, ${time} FROM moved RETURNING id, type, data, at
    )
    SELECT moved.*, (SELECT json_agg(json_build_object('type', e.type, 'data', e.data, 'at', e.at) ORDER BY e.id)
                     FROM (SELECT id, type, data, at FROM order_events WHERE order_id = $1 UNION ALL SELECT * FROM event) e) AS timeline
    FROM moved`, [id, to, JSON.stringify({ status: to, reason }), actor.role, actor.id]);
  return order;
}

export const freeRiderSlot = (client, riderId) => client.query('UPDATE riders SET load = load - 1 WHERE id = $1', [riderId]);

// The live offer holds one slot of the rider, so the slot is freed only if there was one.
export async function releaseOffer(client, orderId) {
  const [offer] = await client.query(`
    UPDATE offers SET status = 'REVOKED', resolved_at = now()
    WHERE order_id = $1 AND status IN ('PENDING', 'ACCEPTED') RETURNING rider_id`, [orderId]);
  if (offer) await freeRiderSlot(client, offer.rider_id);
}
