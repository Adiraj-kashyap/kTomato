# M07 Live tracking and ETA

**Goal:** 15 points. Events arrive, the ETA makes sense.

**Read:** docs/CONTRACT.md (Tracking), docs/DESIGN.md (Redis keys), docs/logs/M05.md, docs/logs/M06.md
**Skills:** redis-connections
**Patterns:** observer, backpressure, adapter, circuit breaker

## Build
- `tracking/eta.js`, pure: `eta({ order, rider, now })` in seconds.
  - Travel = straight line x 1.4 for roads / speed. Speed is the rider's smoothed speed, or 22 km/h when unknown.
  - PLACED, ACCEPTED: remaining preparation + 3 minutes to find and bring a rider + pickup handover (2 min) + trip.
  - READY, no rider: 3 minutes + handover + trip. READY with rider: rider to restaurant + handover + trip.
  - PICKED_UP: rider to customer + 1 minute at the door.
  - Never below 30 s before delivery. Remaining preparation never below 0, and once overdue it adds 5 minutes, because "0 minutes left" on a late order is a lie.
- `tracking/publisher.js`: `publishOrder(orderId, type)` builds the state and publishes to `ch:order:{id}`. Called by `onStatusChanged`, by accept, and by a ping for each order the rider carries.
- For pings, avoid a Postgres query each time: cache the static parts of a live order (points, status, customer) in a Redis hash when assigned, and refresh it on status change.
- `tracking/gateway.js`: **one** subscriber connection per process and a `Map<orderId, Set<response>>`. Subscribe on the first viewer, unsubscribe after the last. Never one Redis connection per viewer: the host allows 50.
- `tracking/routes.js`: authenticate, authorise, `reply.hijack()`, headers `text/event-stream`, `cache-control: no-cache, no-transform`, `x-accel-buffering: no`, then the snapshot.
  - Subscribe **before** reading the snapshot, and hold events until it is sent. Otherwise a change in between is lost.
  - If `write()` returns false, keep only the newest pending message for that viewer until `drain`.
  - Heartbeat every 15 s from one shared timer. Clean up on `close`.
  - An `eta` message every 15 s when nothing else was sent, so the number keeps moving while the food is being cooked.

## Optional, only if ahead of the cut-off
`tracking/route.js`: openrouteservice directions at `https://api.heigit.org`, cached per order and leg, 1.5 s timeout, breaker opens after 3 failures for 60 s, falls back to the estimate. Look up the current path in their docs first.

## Acceptance
- Snapshot within a second, `type`, `status`, `rider`, `eta_seconds` in every message.
- A ping reaches the viewer within budget. Log the measured time.
- ETA falls as the rider approaches.
- Strangers get 403. Closing the client frees the subscription: test that the Map is empty afterwards.

## Test
ETA as a table: phase, distance, speed, expected range. Include a rider standing still.
