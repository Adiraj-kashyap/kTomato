# M10 Bonus

**Goal:** up to 30 points for "any bonus feature, working live". The most points per hour in the project. Do them in this order, and commit and deploy after each.

**Read:** docs/logs/M06.md, docs/logs/M08.md, src/modules/dispatch/scoring.js, docs/DECISIONS.md D9
**Patterns:** strategy, rate limiting per user

## 1. Rate limiting
- `@fastify/rate-limit`, Redis store, keyed by user id. Set `hook: 'preHandler'`, because the default runs before authentication and would only know the IP. Fall open if Redis is down.
- Per user per minute: support 20, order creation 60, location 120, everything else 600. The test hook, webhook and health are not limited.
- 429 in the error envelope, with `Retry-After`.
- The judges' simulator must stay far below every limit. Run it.

## 2. Batching: two orders, one trip
- A rider who already holds exactly one order **not yet picked up**, whose pickup is within 500 m of the new one, may be preferred if the combined trip is short: pickup A, pickup B, then the better order of the two drops, against the two separate trips. Accept when it saves at least 20% of total distance and delays the first customer by under 6 minutes.
- Implement as `batchScore` in `scoring.js`. The candidates' live orders come in the same ranking query, not one query per rider.
- Return `batch: { with_order_id, saved_m }` in the offer list, and write it to order_events, so it can be shown working.
- Without a good match, ranking stays pure distance. The nearest-rider check must still pass.

## 3. Surge-aware assignment
- Every 10 s: waiting READY orders / free slots within 3 km of the restaurant, for areas that have waiting orders. Store it in Redis with a 30 s expiry.
- Above 1.5: search 8 km at once instead of 3 km first, allow batching up to 1 km, and give the oldest waiting orders a higher BullMQ priority.
- Do not change prices. The webhook compares the amount with the total.
- Show the ratio in `/api/ops/metrics`.

## Acceptance
- Check M10, and the judges' run again, locally and live.
- One test per feature that fails when the feature is switched off (`BATCHING=false`, `SURGE=false`).
- A short "See the bonus features work" section for the README, with curl commands. Judges give points only for what they can see.
