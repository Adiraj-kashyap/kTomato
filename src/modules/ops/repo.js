const WINDOW = 20_000; // events. The primary key finds them, so the cost does not grow with the table.

export async function ordersByStatus(db) {
  const rows = await db.query('SELECT status, count(*)::int AS count FROM orders GROUP BY status');
  return Object.fromEntries(rows.map((row) => [row.status, row.count]));
}

export async function openOffers(db) {
  const [{ count }] = await db.query("SELECT count(*)::int AS count FROM offers WHERE status = 'PENDING'");
  return count;
}

// READY to the first offer. An order whose READY is older than the window is left out, because its first offer may be too.
export async function dispatchTimes(db) {
  const [row] = await db.query(`
    SELECT count(*)::int AS orders,
           round(percentile_cont(0.5) WITHIN GROUP (ORDER BY ms))::int AS p50_ms,
           round(percentile_cont(0.95) WITHIN GROUP (ORDER BY ms))::int AS p95_ms
    FROM (
      SELECT extract(epoch FROM min(at) FILTER (WHERE type = 'OFFERED')
                              - min(at) FILTER (WHERE type = 'STATUS' AND data->>'status' = 'READY')) * 1000 AS ms
      FROM order_events WHERE id > (SELECT max(id) FROM order_events) - $1 GROUP BY order_id
    ) waits WHERE ms IS NOT NULL`, [WINDOW]);
  return row;
}

export const recentOrders = (db) => db.query(`
  SELECT id, status, payment_status, rider_id, prep_minutes, pickup_lat, pickup_lng, drop_lat, drop_lng,
         created_at, accepted_at, ready_at, assigned_at, picked_up_at, delivered_at, cancelled_at
  FROM orders WHERE status IN ('PLACED', 'ACCEPTED', 'READY', 'PICKED_UP') OR greatest(delivered_at, cancelled_at) > now() - interval '24 hours'`);

export const offerEvents = (db, orderIds) => db.query(`
  SELECT order_id, type FROM order_events
  WHERE order_id = ANY($1::uuid[]) AND type IN ('OFFERED', 'OFFER_EXPIRED', 'OFFER_DECLINED')`, [orderIds]);
