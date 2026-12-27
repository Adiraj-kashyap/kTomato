# E03: finding the nearest riders

**Question:** is Redis GEOSEARCH faster than a distance formula in Postgres?

**Options:** `redis` is `findNear`, the code the app runs: GEOSEARCH, then ZMSCORE to drop silent riders. `postgres` is the haversine formula inside a latitude and longitude box, with an index. 2,000 riders over about 20 km, one in five silent, the nearest 10 within 3 km. Before timing, the bench checks that both give the same distances within 3 m for 200 places.

**Result** (27 Dec 2026, laptop, Docker, ms):

| Option | p50 | p95 |
|---|---|---|
| redis (in use) | 1.744 | 2.494 |
| postgres | 1.608 | 2.221 |

No clear winner. Postgres had the lowest p95 in 3 rounds and Redis in 2.

**Why Redis stays:** not for the speed of this query. The positions are in Redis because writing them there is faster (E01). Asking Postgres would mean writing every ping to Postgres too.

`findNear` makes two round trips and Postgres makes one. A script could make it one. That is not done, because dispatch runs in a worker with a 500 ms budget.

**What would change our mind:** needing to filter by data that only Postgres has, such as vehicle type.

**Not measured:** Postgres while it also takes 400 position writes a second, and more than 2,000 riders.
