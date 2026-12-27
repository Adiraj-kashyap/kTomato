# M08 Load proof

**Goal:** know, not hope, that the judges' run passes on the live URL.

**Read:** docs/PERFORMANCE.md, docs/logs/M06.md, docs/logs/M07.md
**Patterns:** none new. This module measures.

## Steps
1. `node kit/judge-sim.mjs --spawn`. Any double assignment, capacity breach or 5xx: stop and find the cause. Load `systematic-debugging`.
2. Run the M06 invariant query on the database afterwards. Expect no rows.
3. Harder than the judges: `--riders 100 --orders 600 --seconds 60`. Correctness must hold. Being slower is fine.
4. Break things during a run: restart Redis (`docker compose restart redis`) in the middle. Orders must still finish, because the sweeper repairs. This is the best interview story you have. Log what happened.
5. Push, then `node kit/live.mjs --sim`. Compare with PERFORMANCE.md. If it misses, follow its list in order.
6. If CPU is the limit on the free plan, tell the user plainly: "Move Render to Starter for January", with the two measured numbers.
7. `scripts/simulate.js` (G2): 200 orders and 100 riders who really move. Riders travel along a line toward the restaurant and then the customer at 20 to 35 km/h, ping every 5 s, and 10% ignore offers. Prints a summary line every 10 s. Options for base URL, counts and seed. It uses only the public API.
8. `GET /api/ops/metrics`: counts by status, open offers, online riders, queue depth, dispatch p50 and p95 from `order_events`. One cheap query each.

## Acceptance
- Local and live judge runs pass. Copy both result tables into the log. They go in the README.
- Slow checks were run once against the live URL (`node kit/live.mjs --slow --only M06`).

## Watch for
- Your own internet can be the bottleneck in the live run. Compare client p95 with the server's own numbers before blaming the server.
