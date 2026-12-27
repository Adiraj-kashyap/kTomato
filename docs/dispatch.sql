-- The transactions that make double assignment impossible. $n are bind parameters.
-- These were run under parallel load before being put here. Port them, do not redesign them.

-- ============ A. OFFER (worker, one job per order) ============
BEGIN;
-- A1. Serialise all dispatch work for this order.
SELECT id, eval_batch FROM orders
 WHERE id = $1 AND status = 'READY' AND rider_id IS NULL FOR UPDATE;            -- 0 rows: stop, nothing to do
SELECT 1 FROM offers WHERE order_id = $1 AND status = 'PENDING';                -- 1 row: stop, already offered
-- A2. Rank the riders Redis returned ($2 uuid[], $3 distance int[]).
SELECT r.id, c.dist
  FROM unnest($2::uuid[], $3::int[]) AS c(id, dist)
  JOIN riders r ON r.id = c.id
  JOIN users  u ON u.id = r.id
 WHERE r.load < r.capacity
 ORDER BY ($4::uuid IS NOT NULL AND u.eval_batch IS DISTINCT FROM $4::uuid),    -- test batches do not steal each other's riders
          (SELECT count(*) FROM offers o WHERE o.order_id = $1 AND o.rider_id = r.id), -- riders who let it expire go last
          c.dist
 LIMIT 5;
-- A3. Reserve capacity. Try the ranked riders in turn until one UPDATE returns a row.
UPDATE riders SET load = load + 1 WHERE id = $1 AND load < capacity RETURNING id;
-- A4.
INSERT INTO offers (order_id, rider_id, distance_m, expires_at)
VALUES ($1, $2, $3, now() + make_interval(secs => $4)) RETURNING id, expires_at;
COMMIT;

-- ============ B. ACCEPT (HTTP request) ============
BEGIN;
SELECT order_id, rider_id FROM offers WHERE id = $1;                            -- plain read: 404 if missing, 403 if not this rider
SELECT status, rider_id FROM orders WHERE id = $1 FOR UPDATE;                   -- order first (lock order)
UPDATE offers SET status = 'ACCEPTED', resolved_at = now()
 WHERE id = $1 AND status = 'PENDING' AND expires_at > now() RETURNING id;      -- 0 rows: ROLLBACK, 409
UPDATE orders SET rider_id = $2, assigned_at = now()
 WHERE id = $1 AND status = 'READY' AND rider_id IS NULL RETURNING id;          -- 0 rows: ROLLBACK, 409
COMMIT;                                                                         -- load does not change: it was reserved in A3

-- ============ C. EXPIRE (delayed job at 30 s, and the sweeper as a safety net) ============
BEGIN;
SELECT id FROM orders WHERE id = $1 FOR UPDATE;
UPDATE offers SET status = 'EXPIRED', resolved_at = now()
 WHERE id = $2 AND status = 'PENDING' AND expires_at <= now() RETURNING rider_id; -- 0 rows: it was accepted, stop
UPDATE riders SET load = load - 1 WHERE id = $1;
COMMIT;                                                                         -- then enqueue dispatch for the order again

-- ============ D. RELEASE (delivered, or cancelled while READY) ============
-- Same shape: lock the order, change it, then: UPDATE riders SET load = load - 1.
-- Cancel also turns the live offer (PENDING or ACCEPTED) into REVOKED, and frees load once.
