# E03: finding the nearest riders

**Question:** is Redis GEOSEARCH faster than a distance formula in Postgres?

**Options:** `redis` is `findNear`, the code the app runs: one script with GEOSEARCH that drops silent riders inside Redis. `postgres` is the haversine formula inside a latitude and longitude box, with an index. 2,000 riders over about 20 km, one in five silent, the nearest 10 within 3 km. Before timing, the bench checks that both give the same distances within 3 m for 200 places.

**Result** (27 Dec 2026, laptop, Docker, ms):

| Option | p50 | p95 |
|---|---|---|
| redis (in use) | 1.024 | 1.549 |
| postgres | 1.641 | 2.414 |

Redis had the lowest p95 in all 5 rounds.

The first version used two trips, GEOSEARCH and then ZMSCORE. It had no clear winner: p95 2.494 against 2.221 ms. M06 replaced it for another reason. With about 20,000 mostly silent riders in one circle, 20 searches at once all failed after 2 s, because every rider was sent to Node and back. With the script all 20 finished in 0.5 s.

**Why Redis stays:** this query is faster there now, and writing them there is faster (E01). Asking Postgres would mean writing every ping to Postgres too.

**What would change our mind:** needing to filter by data that only Postgres has, such as vehicle type.

**Not measured:** Postgres while it also takes 400 position writes a second, and more than 2,000 riders in this comparison.
