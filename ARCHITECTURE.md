# Architecture

One Node process with a queue. Postgres decides, Redis is fast and may lose everything, and no request waits for dispatch.

```mermaid
flowchart LR
  C[Customer] -->|orders| API
  S[Restaurant] -->|status| API
  R[Rider] -->|poll, accept| API
  R -->|ping every 5 s| LOC[Location ingest]
  P[Payment provider] -->|signed webhook| API
  API -->|commit| PG[(Postgres: truth)]
  API -->|enqueue after commit| Q[[BullMQ queue]]
  LOC -->|one script| RD[(Redis: positions, last seen)]
  Q --> W[Dispatch worker]
  W -->|who is near| RD
  W -->|offer, one transaction| PG
  SW[Sweeper] -->|finds lost work| PG
  SW --> Q
  API -->|publish| PS((Redis pub/sub))
  LOC -->|publish| PS
  PS --> GW[Realtime gateway] -->|SSE| C
```

The code is in `src/modules`, one folder per feature: `routes.js` is HTTP, `service.js` the rules, `repo.js` the SQL.

## Data model

| Table | What it holds | What it guards |
|---|---|---|
| `users` | all four roles, with a location for restaurants and customers | unique email |
| `riders` | `capacity` and `load` | `CHECK (load >= 0 AND load <= capacity)` |
| `menu_items` | prices in paise | the client cannot choose a price |
| `orders` | status, payment status, rider, items, total | one order per customer and idempotency key. No kitchen work before payment |
| `offers` | one row per rider asked, with `expires_at` | a unique index allows one live offer per order |
| `order_events` | everything that happened, in order | timeline and delay reasons |
| `payment_events` | webhook events by the provider's id | the primary key stops a replay |

`load` counts open offers plus accepted orders that are not delivered. An open offer already takes a place, so accepting cannot fail for lack of room.

Redis holds rider positions, when each rider was last seen, the queue and the counters of the rate limits. A rider's position is worthless a minute later, so it never goes to Postgres.

## The life of an order

1. The customer sends `POST /api/orders` with an `Idempotency-Key`. A repeat returns the same order.
2. The payment webhook arrives. The server checks the HMAC over the raw bytes, the age (300 s at most) and the amount. The order becomes ACCEPTED in the same transaction that stores the event.
3. The restaurant sets READY. The request commits, adds a job to the queue and returns.
4. The worker asks Redis for riders within 3 km, then 8 km, nearest first, without those who were silent for 60 s. One transaction reserves a place on the best rider and creates the offer.
5. The rider accepts, and the order is theirs. If they decline or 30 s pass, the place is freed and the order goes to the next rider. Someone who let it pass is asked again only when nobody else within 8 km is free.
6. PICKED_UP and DELIVERED come from the assigned rider only. Delivery frees the place, and the oldest waiting orders nearby are tried at once.

The process can die between the commit and the queue. The sweeper covers that: every 5 s (30 s when idle) it looks in Postgres for READY orders without an offer and for offers past their time. In a test run Redis was restarted 15 s into the load. It came back empty, and 150 of 150 orders were delivered.

## How double assignment is prevented

There are four guards, and they back each other up.

1. Offer, accept and expiry lock the order row first, so work on one order happens one after the other.
2. Accept is one conditional statement. It changes the offer only while it is PENDING and `expires_at > now()`, so one request can win.
3. `rider_id` is set only while it is NULL.
4. The unique index `one_live_offer_per_order` refuses a second live offer, even if the code above it has a bug.

Every transaction locks in the same order: orders, offers, riders. That avoids deadlocks. Transactions contain only SQL, so a slow network never holds a lock.

Capacity works the same way. `UPDATE riders SET load = load + 1 WHERE load < capacity` runs before the offer exists, and the CHECK constraint is behind it. The tests run 50 orders for 10 places, and 100 rounds each of accept against expiry and accept against cancel.

## What happens on accept after the timeout

The rider gets `409 OFFER_EXPIRED` and nothing changes. The clock is `now()` in Postgres, never the phone or the Node server. It does not matter whether the expiry job has already run, because the accept statement checks the time itself.

If accept and expiry come at the same moment, the order lock makes one wait. The second one finds the offer closed. The place on the rider is freed once, by whichever request closed the offer.

A second accept of an offer that was already accepted is `409 OFFER_NOT_OPEN`, with the order id in the message. A client that lost the first reply can recover from that.

## How location writes scale

Storing a ping is one trip to Redis and does not touch Postgres. (The rate limiter adds a second trip, and a rider who comes back online causes one query for waiting orders.) One Lua script drops pings that arrive late, updates the position, the last-seen time and the speed, and publishes to the orders the rider carries. In our comparison this had a p95 of 1.2 ms, and an upsert in Postgres 4.4 ms (E01, on a laptop).

The number of writes depends on riders, not on orders: 2,000 riders with a ping every 5 s are 400 writes a second. Each rider overwrites one entry, so the data does not grow with time. Silent riders leave the search set after 60 s, which keeps the search fast.

Viewers do not multiply this. The process with the open stream subscribes to the order's channel, so any API process can serve any customer.

## Trade-offs

Every choice, with its cost, is in [docs/DECISIONS.md](docs/DECISIONS.md). These are the ones we would expect questions about.

| Choice | Instead of | What it costs |
|---|---|---|
| Server-Sent Events | WebSocket, polling | One direction only, and browsers need the token in the URL. An update arrived in 18 ms p95, with polling every 2 s in 1930 ms (E04) |
| An open offer takes a place on the rider | checking room at accept | An ignored offer blocks one place for 30 s |
| Offers go to one rider at a time | asking several, first one wins | Slower when riders ignore offers. The brief asks for it |
| Positions only in Redis | PostGIS | After a Redis restart riders are unknown until their next ping. The list of orders they carry comes back at pickup, or within 15 s if somebody is watching |
| Sweeper that reads Postgres | an outbox table | A lost job is found a few seconds late |
| JavaScript and plain SQL | TypeScript, an ORM | Fewer hints in the editor. The locking stays visible |
| Verified tokens are remembered | checking each time | An account could not be locked out before its token expires, which was already so |
| Free hosting, cheaper code | a bigger server | No CPU reserve under the judges' load |

Two ideas were tried and dropped. Timers in the process instead of delayed jobs saved 16% per order but nothing in the whole app (F02). Reading a ping before writing it needed a second trip and was slower (E02).

Known gaps: the ETA is an estimate without roads, and it ignores the detour for a second order. The connection to the hosted Postgres is encrypted but does not check the certificate. Queries have no time limit. Losing Redis for longer than 2 s under load was not tested.

## At ten times the load

We did not measure this. The plan is:

1. The server's CPU was the limit in every slow run, so first a paid instance, then several API processes behind a balancer. Tracking already works on any of them.
2. Run the worker and the sweeper as their own service. Today they share the process with the API, and there is no switch for it yet. Two workers are safe, because the locks are in Postgres.
3. Replace polling for offers with a push to the rider. Polling is most of the requests today: 10,303 of 15,610 in the live run, not counting reads.
4. Split the positions by city, so that one Redis does not hold them all.
5. Postgres comes last. Indexes on waiting orders and open offers stay small, because they contain only unfinished work. `order_events` is what grows, and old events can move out.
