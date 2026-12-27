# Patterns: where each one earns its place

Rule: name the problem first. If the plain version is shorter and just as safe, use it. When you apply one, add a line to the module log: pattern, file, problem it solves. Do not add patterns that are not in this list without a DECISIONS.md entry.

## Low level design

| Pattern | Where | Problem it solves | Plain form in this codebase |
|---|---|---|---|
| State machine | orders/machine.js (M03) | rules scattered in ifs | a frozen table of from, to, who, guard, and one `transition()` function |
| Repository | every repo.js | SQL mixed with rules | exported functions that take a client as first argument |
| Unit of work | db/pool.js `tx(fn)` (M01) | half-finished writes | BEGIN, run, COMMIT, or ROLLBACK and rethrow. Retries once on 40001 and 40P01 |
| Strategy | dispatch/scoring.js (M06, M10) | nearest today, batching and surge tomorrow | `score(rider, order, context)` returns a number. Swappable by config |
| Adapter | payments/provider.js, support/llm.js, tracking/route.js | outside services change or fail | one small function each, with a fake for tests |
| Observer | tracking (M07) | orders must not know who is watching | publish to a channel, the gateway fans out |
| Dependency injection | app.js `buildApp({ db, redis, clock, llm })` | tests need fakes and a clock | plain function arguments, no container |
| Null object | support template answerer (M09) | the model is down | same interface as the model, always works |
| Fail fast config | config.js (M01) | crash at 2 am from a missing variable | throw at boot with every missing name |

SOLID, in short: routes, rules and SQL are separate files (S), new scoring needs no change to the worker (O), fakes behave like the real adapter (L), adapters expose one or two functions (I), services receive their dependencies (D).

## High level design

| Pattern | Where | Problem it solves |
|---|---|---|
| Modular monolith, with roles | server.js | one deploy today, split later |
| Queue based load levelling | BullMQ (M06) | a dinner rush must not slow the API |
| Transactional outbox, reduced | orders table plus sweeper (M06) | a crash between commit and enqueue. The READY row is the outbox entry |
| Idempotent receiver | orders (M03), webhook (M04), jobs (M06) | everything is delivered at least once |
| Reservation | `riders.load` (M06) | overselling a rider |
| Hot and cold data split | Redis and Postgres (M05) | 400 writes a second of throwaway data |
| Publish and subscribe fan-out | tracking (M07) | any instance can serve any viewer |
| Event log | order_events (M03) | "why is it late" needs history, not only state |
| Timeout, circuit breaker | support/llm.js, tracking/route.js (M07, M09) | a slow third party must not hang a customer |
| Bulkhead | separate Redis clients for commands, subscriber and queue | a blocked queue connection must not stop pings |
| Backpressure | drop stale location frames for slow viewers (M07) | one bad phone must not fill memory |
| Rate limiting per user | M10 | abuse, without hurting judges who share one IP |

## Considered and rejected (good interview answers)

| Idea | Why not here |
|---|---|
| Redis lock (Redlock) for assignment | the truth is in Postgres, so the lock belongs there too. A Redis lock can expire while its holder is still working |
| Microservices, Kafka | one team, one city, one day. The queue gives the same decoupling |
| Event sourcing | the log is kept for history, but rebuilding state from it buys nothing here |
| Serializable isolation everywhere | row locks and conditional updates are enough, and do not need retries |
| PostGIS for rider positions | every ping would become a row update and vacuum work |
