# Speed budgets

Measured inside the server (Fastify `reply.elapsedTime`), because distance to the judge adds a constant we do not control.

| Request | p95 server time |
|---|---|
| Location ping | 10 ms |
| GET offers | 20 ms |
| GET order | 25 ms |
| Create, status, accept, webhook | 60 ms |
| READY to offer visible | 500 ms |
| Ping to customer's screen | 300 ms |
| Support answer | 6 s with the model, 100 ms with the template |

## How to stay inside them

- App, Redis and Postgres in the same region. A cross-region database adds its round trip to every query of every transaction. Nothing else here matters as much.
- Count round trips. A transaction is BEGIN, statements, COMMIT, each one a trip. Combine statements with CTEs where it stays readable.
- One Redis pipeline per request.
- No N+1 queries. `GET /api/orders/:id` is one query plus one Redis read.
- Response schemas on every route: Fastify serialises them faster and they document themselves.
- Pool of 10 Postgres connections. More does not help on a small database and may hit the host's limit.
- Log at `info` one line per request, never bodies. Skip logging for `/healthz` and pings.
- Never `await` publishing or enqueueing in series when `Promise.all` works. Always after commit.

## If the live load test misses (M08), try in this order, measure after each

1. Check that all three services are in the same region.
2. Check CPU on the Render dashboard. A bare reference server used about 0.09 CPU under the judges' load, and the free plan gives 0.1. It was pinned on 27 December. We stay on Free (D16), so the CPU per request must fall. See FREE.md.
3. Cache verified JWTs in a bounded Map until they expire. Offer polling is the most frequent call.
4. Skip the offers query when a Redis flag says the rider has none. The flag is set after an offer commits. If Redis has no answer, ask Postgres.
5. Lower the log level.

## Web page

First load at most 60 KB gzip of JS and CSS. Three.js is a dynamic import after first paint. 60 fps on a laptop with integrated graphics: one InstancedMesh per kind of object, no shadows, pixel ratio capped at 1.5, stop rendering when the tab is hidden.
