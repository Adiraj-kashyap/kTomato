# M06 Dispatch worker and offers

**Goal:** 20 points, the heart of the project. Take your time here.

**Read:** docs/dispatch.sql (all of it), docs/DESIGN.md (from "Dispatch, start to finish" to "Timing"), docs/CONTRACT.md (Riders), docs/DECISIONS.md D5 to D8, docs/logs/M03.md, docs/logs/M05.md
**Skills:** supabase-postgres-best-practices (locks)
**Patterns:** queue based load levelling, reservation, reduced outbox, idempotent receiver, strategy

## Build
- `dispatch/repo.js`: transactions A to D from dispatch.sql, ported as they are. They were tested under load.
- `dispatch/scoring.js`: `rank(candidates, order, context)`. Today: same batch first, fewest past offers for this order, then distance. M10 swaps it.
- `dispatch/queue.js`: one BullMQ queue `dispatch` with two job names.
  - `dispatch` `{ orderId }`, jobId `dispatch-<orderId>-<n>`. A custom id must not contain a colon, and an id that already finished is ignored unless removed, so set `removeOnComplete: true` and `removeOnFail: 100`.
  - `expire` `{ orderId, offerId }`, delayed by the lifetime plus 50 ms.
- `dispatch/worker.js`: concurrency 20. Jobs are safe to repeat, so losing or doubling one is harmless.
- `dispatch/sweeper.js`: DESIGN.md step 7. Uses FOR UPDATE SKIP LOCKED with a limit, so two instances do not fight.
- Wire `onStatusChanged`: READY enqueues. DELIVERED and CANCELLED release load and wake waiting orders, oldest first, limited to the number of slots freed.
- Offer routes: list, accept, decline. Accept calls the transaction and maps 0 rows to the right code: read the offer again to tell EXPIRED from not open.
- After accept: add the order to `rider:{id}:orders` in Redis. After delivery: remove it. Both after commit.
- Offer list: only PENDING and `expires_at > now()`, joined with the pickup point. One query.

## Acceptance (every one has a check)
- Nearest online rider with room gets it, and only that rider.
- 20 parallel accepts: one 200.
- An expired offer goes to the next rider. The late accept is 409 and changes nothing, even if the expiry job has not run yet.
- Capacity 2 with 5 ready orders: exactly 2 held. Delivering one brings the next offer within seconds.
- Cancel withdraws the offer. A rider who comes online later gets the waiting order.
- A rider silent for 60 s gets nothing.

## Race tests to write (`test/dispatch.race.test.js`)
1. The same dispatch job run 20 times in parallel makes one offer.
2. 50 orders, 5 riders with capacity 2, all dispatched at once: 10 offers, every load at 2.
3. Accept against expire at the same moment, 100 rounds: always exactly one outcome, and load is right after each.
4. Accept against cancel, 100 rounds, same assertion.
5. After every test, this query returns no rows. Put it in a helper:
```sql
SELECT r.id FROM riders r LEFT JOIN offers f ON f.rider_id = r.id LEFT JOIN orders o ON o.id = f.order_id
GROUP BY r.id, r.load
HAVING r.load <> count(*) FILTER (WHERE f.status = 'PENDING' OR (f.status = 'ACCEPTED' AND o.status IN ('READY','PICKED_UP')));
```

## Watch for
- Enqueue after COMMIT. Inside the transaction the worker can run before the row is visible.
- Do not hold a transaction while asking Redis. Get candidates first, then BEGIN.
- With 100 riders polling every second, the offers query is the most frequent in the system. EXPLAIN it.
