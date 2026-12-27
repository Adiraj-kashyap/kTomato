# Design

## Shape

One Node process, split into modules that talk through functions, a queue and pub/sub. `ROLE=all|api|worker` picks what a process runs, so the same image can later become several services.

```mermaid
flowchart LR
  C[Customer] -->|orders, SSE| API
  S[Restaurant] -->|status| API
  R[Rider] -->|ping every 5 s| LOC[Location ingest]
  R -->|poll, accept| API
  P[Payment provider] -->|signed webhook| API
  API -->|commit| PG[(Postgres: truth)]
  API -->|enqueue after commit| Q[[BullMQ dispatch queue]]
  LOC -->|one pipeline| RD[(Redis: GEO, last seen)]
  LOC -->|publish| PS((pub/sub))
  Q --> W[Dispatch worker]
  W -->|who is near| RD
  W -->|offer in one transaction| PG
  SW[Sweeper] -->|repairs anything missed| PG
  SW --> Q
  API -->|publish| PS --> GW[Realtime gateway] -->|SSE| C
```

## Folders

```
src/
  server.js            reads config, builds the app, listens, closes cleanly
  app.js               buildApp(deps): used by server.js and by tests
  config.js            validates env once, fails fast
  lib/ errors.js  geo.js  hash.js
  db/  pool.js (query, tx)  migrate.js  seed.js
  redis.js             commands client, subscriber client, key names
  modules/
    auth/ orders/ payments/ riders/ dispatch/ tracking/ support/ ops/ eval/
test/                  mirrors src/modules
scripts/simulate.js
web/                   M11 only
```

## Who owns what

| Data | Lives in | Why |
|---|---|---|
| Orders, offers, load, payments, events | Postgres | must survive, needs transactions |
| Rider position, last seen | Redis | overwritten every 5 s, worthless a minute later |
| Jobs | Redis through BullMQ | rebuilt by the sweeper from Postgres if lost |
| Live fan-out | Redis pub/sub | losing one message is fine, the next one carries full state |

## Redis keys

| Key | Type | Content |
|---|---|---|
| `geo:riders` | GEO | position of every rider seen |
| `riders:seen` | sorted set | rider id scored by last ping, in ms |
| `rider:{id}:loc` | hash | lat, lng, ts, client_ts, speed. Expires after 1 hour |
| `rider:{id}:orders` | set | order ids being carried, so a ping knows whom to notify |
| `order:{id}:live` | hash | stage, and the parts of an assigned order that a ping needs. Expires after 1 hour, rebuilt from Postgres |
| `surge:areas` | hash | restaurant id to waiting orders, free slots, ratio. Rewritten every 10 s, expires after 30 s |
| `limit:...` | counter | requests of one user in the current minute |
| `ch:order:{id}` | channel | updates for one order |

## Dispatch, start to finish

1. Restaurant sets READY. The request commits, then adds job `dispatch-<orderId>`. BullMQ refuses a colon in a custom job id, so use a dash.
2. The worker asks Redis for riders within 3 km, then 8 km, sorted by distance, and drops those not seen in 60 s. In a surge it asks for 8 km at once.
3. In one transaction it locks the order, ranks the riders (a good shared trip first, then distance), reserves one unit of load on the first that has room, and inserts the offer. See `dispatch.sql` A.
4. It adds a delayed job for the offer's expiry.
5. Accept: transaction B. Expiry: transaction C, then dispatch again. The rider who ignored it is ranked last for this order.
6. Nobody free: try again after 1 s, then 2 s, 4 s, at most 5 s. Any event that frees a rider (delivered, declined, cancelled, came online) also dispatches the oldest waiting orders immediately.
7. The sweeper runs every 5 s while work is open and every 30 s when idle. It expires overdue offers and enqueues READY orders that have no rider and no open offer. This is why a crash between "commit" and "enqueue" loses nothing.

## Why no order goes to two riders

Four independent layers. Any one would be enough.

1. The order row is locked during offer and accept, so work on one order is serial.
2. Accept is a conditional update: only a PENDING, unexpired offer changes, and only one request can change it.
3. `rider_id` is set only `WHERE rider_id IS NULL`.
4. A unique index allows one live offer per order. A bug above it becomes an error, never a double assignment.

Capacity works the same way: `load` includes open offers, is raised by a conditional update before the offer exists, and a CHECK constraint refuses `load > capacity`.

## Timing

| Fact | Value |
|---|---|
| Offer lifetime | 30 s, judged by Postgres `now()`, never by a Node clock |
| Offline after | 60 s without a ping. Checked at query time, so it is exact |
| Webhook clock window | 300 s |

## Scaling path (for ARCHITECTURE.md and the interview)

- 50,000 orders a day is about 0.6 a second on average, and perhaps 5 a second at dinner. Locations are the real load: 2,000 riders at one ping per 5 s is 400 writes a second.
- Pings never reach Postgres. Each is one Redis round trip with a fixed number of O(log n) commands.
- Next steps when one box is not enough: run `ROLE=worker` separately, add API instances behind a balancer (SSE works on any instance because fan-out is Redis pub/sub), then split `geo:riders` by city.
- The queue absorbs a spike: READY returns instantly and dispatch latency grows instead of requests failing.
