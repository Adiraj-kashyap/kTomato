# E01: where to store a rider's position

**Question:** Redis or Postgres for a position that is replaced every 5 seconds?

**Options:** `redis` is `recordLocation`, the code the app runs. `postgres` is one upsert. Both store position, last seen and smoothed speed, and return the orders the rider carries. The jump rule differs slightly: the upsert caps a jump at 100 km/h instead of skipping it. 2,000 riders, one call at a time.

**Result** (27 Dec 2026, laptop, Docker, ms):

| Option | p50 | p95 |
|---|---|---|
| redis (in use) | 0.752 | 1.216 |
| postgres | 3.146 | 4.431 |

Redis had the lowest p95 in all 5 rounds.

**Why Redis:** it is faster here, and pings take no connection from the Postgres pool of 10 that orders need. A lost position is replaced by the next ping. Postgres commits each write to disk, which this data does not need.

**What would change our mind:** a need to keep the route history. Then positions would also be saved in batches.

**Not measured:** many pings at once, and the live server.
